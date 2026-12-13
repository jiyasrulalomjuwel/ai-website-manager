import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type AutomationSchedule,
  type TaskRun,
  type TaskTemplate,
  type Website,
} from '@aiwm/database';
import {
  AppError,
  ErrorCodes,
  capabilitiesFor,
  type TaskCategory,
  type TaskStatus,
  type WebsiteType,
} from '@aiwm/shared';
import {
  DEFAULT_EXECUTION_POLICY,
  DEFAULT_RETRY_POLICY,
  isTerminal,
  type RetryPolicy,
} from '@aiwm/task-engine';
import { PrismaService } from '../../database/prisma.service.js';
import {
  WebsitesService,
  type WebsiteAccessActor,
} from '../websites/websites.service.js';
import { TaskEventsService } from './task-events.service.js';
import { TaskQueues } from './task-queues.service.js';
import { TaskTemplatesService } from './task-templates.service.js';
import type { CreateTaskInput, ListTasksQuery } from './tasks.schemas.js';

export interface NormalizedTaskSpec {
  taskType: TaskCategory;
  requiresConnection: boolean;
  writeAccess: boolean;
  estimatedTokens: number;
  maxCostUsd: number;
}

const CONNECTION_TASK_TYPES = new Set<TaskCategory>(['SYNC']);
const WRITE_TASK_TYPES = new Set<TaskCategory>(['CODE_CHANGE', 'DEPLOYMENT']);

const TOKEN_ESTIMATES: Record<TaskCategory, number> = {
  SYNC: 1_000,
  SEO_AUDIT: 12_000,
  UI_AUDIT: 15_000,
  ANALYTICS: 6_000,
  RESEARCH: 20_000,
  PRICE_MONITORING: 10_000,
  CODE_CHANGE: 30_000,
  QA_REVIEW: 15_000,
  DEPLOYMENT: 2_000,
  CUSTOM: 8_000,
};

const COST_ESTIMATES: Record<TaskCategory, number> = {
  SYNC: 0.05,
  SEO_AUDIT: 0.5,
  UI_AUDIT: 0.75,
  ANALYTICS: 0.25,
  RESEARCH: 1,
  PRICE_MONITORING: 0.4,
  CODE_CHANGE: 1.5,
  QA_REVIEW: 0.75,
  DEPLOYMENT: 0.1,
  CUSTOM: 0.3,
};

/** Deterministic normalization of a task into an execution spec. */
export function buildNormalizedSpec(taskType: TaskCategory): NormalizedTaskSpec {
  return {
    taskType,
    requiresConnection: CONNECTION_TASK_TYPES.has(taskType),
    writeAccess: WRITE_TASK_TYPES.has(taskType),
    estimatedTokens: TOKEN_ESTIMATES[taskType],
    maxCostUsd: COST_ESTIMATES[taskType],
  };
}

export type ScheduleWithTemplate = AutomationSchedule & { taskTemplate: TaskTemplate | null };

export interface ScheduledRunOptions {
  scheduledFor: Date | null;
  triggerType: 'SCHEDULE' | 'MANUAL' | 'EVENT';
  idempotencyKey: string;
}

/** Builds the immutable task run payload for a scheduled automation. */
export function buildScheduledRunData(
  schedule: ScheduleWithTemplate,
  options: ScheduledRunOptions,
): Prisma.TaskRunUncheckedCreateInput {
  const taskType = (schedule.taskTemplate?.taskCategory ?? 'CUSTOM') as TaskCategory;
  const instruction = schedule.customPrompt ?? schedule.taskTemplate?.description ?? schedule.name;
  return {
    tenantId: schedule.tenantId,
    websiteId: schedule.websiteId,
    scheduleId: schedule.id,
    taskTemplateId: schedule.taskTemplateId,
    taskType,
    triggerType: options.triggerType,
    executionStatus: 'PENDING',
    idempotencyKey: options.idempotencyKey,
    scheduledFor: options.scheduledFor,
    createdBy: schedule.createdBy,
    attempt: 1,
    inputSnapshot: {
      source: 'schedule',
      scheduleId: schedule.id,
      websiteId: schedule.websiteId,
      instruction,
      prompt: schedule.customPrompt,
      templateId: schedule.taskTemplateId,
      templateSlug: schedule.taskTemplate?.slug ?? null,
      timezone: schedule.timezone,
      executionPolicy: schedule.executionPolicy,
      retryPolicy: schedule.retryPolicy,
    } as Prisma.InputJsonValue,
    normalizedSpec: buildNormalizedSpec(taskType) as unknown as Prisma.InputJsonValue,
  };
}

const UNIQUE_VIOLATION = 'P2002';
const PENDING_RECONCILE_AGE_MS = 2 * 60_000;
const PENDING_WATCHDOG_AGE_MS = 15 * 60_000;

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION;
}

function hashRequest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly websites: WebsitesService,
    private readonly templates: TaskTemplatesService,
    private readonly queues: TaskQueues,
    private readonly events: TaskEventsService,
  ) {}

  async createManual(
    tenantId: string,
    userId: string,
    actor: WebsiteAccessActor,
    input: CreateTaskInput,
    idempotencyKey?: string,
  ): Promise<TaskRun> {
    const website = await this.websites.assertAccess(tenantId, input.websiteId, actor);

    const template = input.taskTemplateId
      ? await this.templates.getById(input.taskTemplateId)
      : null;
    if (input.taskTemplateId && !template) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Task template not found', 404);
    }

    const taskType = (template?.taskCategory ?? 'CUSTOM') as TaskCategory;
    if (template) await this.assertTemplateForWebsite(template, website);

    const executionPolicy = {
      ...DEFAULT_EXECUTION_POLICY,
      ...(input.executionPolicy ?? {}),
    };
    const retryPolicy = { ...DEFAULT_RETRY_POLICY };
    const requestHash = hashRequest({
      websiteId: website.id,
      instruction: input.instruction,
      taskTemplateId: input.taskTemplateId ?? null,
      modelProfileId: input.modelProfileId ?? null,
      agentProfileId: input.agentProfileId ?? null,
      executionPolicy: input.executionPolicy ?? null,
    });
    // Namespace the key by tenant so two tenants can never replay each
    // other's run through the globally unique column.
    const rawKey = idempotencyKey?.trim();
    const key = rawKey ? `${tenantId}:${rawKey}` : `manual-${randomUUID()}`;

    const existing = await this.prisma.taskRun.findUnique({ where: { idempotencyKey: key } });
    if (existing) return this.assertIdempotentReplay(existing, tenantId, requestHash);

    let run: TaskRun;
    try {
      run = await this.prisma.taskRun.create({
        data: {
          tenantId,
          websiteId: website.id,
          taskTemplateId: template?.id ?? null,
          taskType,
          triggerType: 'MANUAL',
          executionStatus: 'PENDING',
          idempotencyKey: key,
          createdBy: userId,
          attempt: 1,
          inputSnapshot: {
            source: 'manual',
            websiteId: website.id,
            // Never normalized or trimmed: the exact user instruction is immutable.
            instruction: input.instruction,
            templateId: template?.id ?? null,
            templateSlug: template?.slug ?? null,
            agentProfileId: input.agentProfileId ?? null,
            modelProfileId: input.modelProfileId ?? null,
            executionPolicy,
            retryPolicy,
            requestHash,
          } as Prisma.InputJsonValue,
          normalizedSpec: buildNormalizedSpec(taskType) as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const replay = await this.prisma.taskRun.findUnique({ where: { idempotencyKey: key } });
        if (replay) return this.assertIdempotentReplay(replay, tenantId, requestHash);
        throw new AppError(ErrorCodes.CONFLICT, 'Idempotency key already used', 409);
      }
      throw error;
    }

    return this.enqueueRun(run);
  }

  private assertIdempotentReplay(existing: TaskRun, tenantId: string, requestHash: string): TaskRun {
    if (existing.tenantId !== tenantId) {
      throw new AppError(ErrorCodes.CONFLICT, 'Idempotency key already used', 409);
    }
    const snapshot = (existing.inputSnapshot ?? {}) as Record<string, unknown>;
    const storedHash = snapshot['requestHash'];
    if (typeof storedHash === 'string' && storedHash !== requestHash) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'Idempotency key was already used with a different request payload',
        409,
      );
    }
    return existing;
  }

  /**
   * Claims a PENDING run as QUEUED *before* adding the BullMQ job so a fast
   * worker can never acknowledge a still-PENDING run and leave it QUEUED
   * forever. If the enqueue itself fails, a guarded update only fails the run
   * when it is still PENDING/QUEUED (never overwriting RUNNING or a terminal
   * state); reconciliation can retry the idempotent job id.
   */
  async enqueueRun(run: TaskRun): Promise<TaskRun> {
    const claimed = await this.prisma.taskRun.updateMany({
      where: { id: run.id, executionStatus: 'PENDING' },
      data: { executionStatus: 'QUEUED' },
    });
    if (claimed.count === 0) {
      return this.prisma.taskRun.findUniqueOrThrow({ where: { id: run.id } });
    }

    const snapshot = (run.inputSnapshot ?? {}) as Record<string, unknown>;
    const storedRetryPolicy = snapshot['retryPolicy'];
    const retryPolicy: RetryPolicy = {
      ...DEFAULT_RETRY_POLICY,
      ...(storedRetryPolicy && typeof storedRetryPolicy === 'object'
        ? (storedRetryPolicy as Partial<RetryPolicy>)
        : {}),
    };
    if (
      storedRetryPolicy === undefined &&
      typeof (snapshot['executionPolicy'] as { maxAttempts?: unknown } | undefined)
        ?.maxAttempts === 'number'
    ) {
      retryPolicy.maxAttempts = (
        snapshot['executionPolicy'] as { maxAttempts: number }
      ).maxAttempts;
    }

    let createdSyncRunId: string | undefined;
    try {
      if (run.taskType === 'SYNC') {
        const connection = await this.prisma.websiteConnection.findUnique({
          where: { websiteId: run.websiteId },
        });
        if (!connection) {
          throw new AppError(
            ErrorCodes.CONNECTION_NOT_FOUND,
            'No remote connection configured for website',
            409,
          );
        }
        const completedSnapshot = await this.prisma.syncSnapshot.findFirst({
          where: { websiteId: run.websiteId, syncStatus: 'COMPLETED' },
          select: { id: true },
        });
        const syncRun = await this.prisma.syncRun.create({
          data: {
            websiteId: run.websiteId,
            direction: 'REMOTE_TO_LOCAL',
            mode: completedSnapshot ? 'INCREMENTAL' : 'INITIAL',
            status: 'PENDING',
            taskRunId: run.id,
          },
        });
        createdSyncRunId = syncRun.id;
        await this.queues.enqueueSync({ syncRunId: syncRun.id, taskRunId: run.id }, retryPolicy);
      } else {
        await this.queues.enqueueTask(run.id, retryPolicy);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failure = { code: 'QUEUE_ERROR', message };
      await this.prisma.taskRun.updateMany({
        where: { id: run.id, executionStatus: { in: ['PENDING', 'QUEUED'] } },
        data: {
          executionStatus: 'FAILED',
          error: failure,
          completedAt: new Date(),
        },
      });
      if (createdSyncRunId) {
        await this.prisma.syncRun
          .update({
            where: { id: createdSyncRunId },
            data: { status: 'FAILED', finishedAt: new Date(), error: failure },
          })
          .catch(() => undefined);
      }
      return this.prisma.taskRun.findUniqueOrThrow({ where: { id: run.id } });
    }

    await this.events
      .append(run.id, { eventType: 'STATE', message: 'Task queued' })
      .catch(() => undefined);
    return this.prisma.taskRun.findUniqueOrThrow({ where: { id: run.id } });
  }

  /**
   * Reconciliation/watchdog for runs that were created but never enqueued
   * (process crash between insert and queue add, Redis outage, ...). Runs
   * older than `reconcileAfterMs` are re-enqueued with the idempotent job id;
   * runs older than `watchdogAfterMs` are failed instead of counting as active
   * forever.
   */
  async reconcilePendingRuns(
    options: { reconcileAfterMs?: number; watchdogAfterMs?: number; limit?: number } = {},
  ): Promise<{ requeued: number; failed: number }> {
    const reconcileAfterMs = options.reconcileAfterMs ?? PENDING_RECONCILE_AGE_MS;
    const watchdogAfterMs = options.watchdogAfterMs ?? PENDING_WATCHDOG_AGE_MS;
    const now = Date.now();
    const result = { requeued: 0, failed: 0 };

    const stale = await this.prisma.taskRun.findMany({
      where: {
        executionStatus: 'PENDING',
        createdAt: { lte: new Date(now - reconcileAfterMs) },
      },
      orderBy: { createdAt: 'asc' },
      take: options.limit ?? 100,
    });

    for (const run of stale) {
      if (run.createdAt.getTime() <= now - watchdogAfterMs) {
        const watchdog = await this.prisma.taskRun.updateMany({
          where: { id: run.id, executionStatus: 'PENDING' },
          data: {
            executionStatus: 'FAILED',
            error: {
              code: 'RECONCILIATION_TIMEOUT',
              message: 'Run was never enqueued and exceeded the watchdog threshold',
            },
            completedAt: new Date(),
          },
        });
        if (watchdog.count > 0) {
          result.failed += 1;
          await this.events
            .append(run.id, {
              level: 'ERROR',
              eventType: 'ERROR',
              message: 'Watchdog failed a run that was never enqueued',
            })
            .catch(() => undefined);
        }
        continue;
      }

      const reconciled = await this.enqueueRun(run);
      if (reconciled.executionStatus === 'QUEUED') result.requeued += 1;
      else if (reconciled.executionStatus === 'FAILED') result.failed += 1;
    }

    return result;
  }

  async list(
    tenantId: string,
    filters: ListTasksQuery,
    actor: WebsiteAccessActor,
  ): Promise<{ items: TaskRun[]; page: number; pageSize: number; total: number }> {
    if (filters.websiteId) {
      await this.websites.assertAccess(tenantId, filters.websiteId, actor);
    }
    const where: Prisma.TaskRunWhereInput = {
      tenantId,
      ...(filters.websiteId ? { websiteId: filters.websiteId } : {}),
      ...(filters.status ? { executionStatus: filters.status } : {}),
      ...(filters.taskType ? { taskType: filters.taskType } : {}),
      ...(actor.isTenantAdmin
        ? {}
        : { website: { members: { some: { userId: actor.userId } } } }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.taskRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      this.prisma.taskRun.count({ where }),
    ]);

    return { items, page: filters.page, pageSize: filters.pageSize, total };
  }

  async get(tenantId: string, runId: string, actor: WebsiteAccessActor): Promise<TaskRun> {
    const run = await this.prisma.taskRun.findFirst({ where: { id: runId, tenantId } });
    if (!run) throw new AppError(ErrorCodes.TASK_NOT_FOUND, 'Task run not found', 404);
    await this.websites.assertAccess(tenantId, run.websiteId, actor);
    return run;
  }

  async listEvents(
    tenantId: string,
    runId: string,
    afterSeq: number,
    pageSize: number,
    actor: WebsiteAccessActor,
  ) {
    await this.get(tenantId, runId, actor);
    const events = await this.prisma.taskRunEvent.findMany({
      where: { taskRunId: runId, seq: { gt: afterSeq } },
      orderBy: { seq: 'asc' },
      take: Math.min(Math.max(pageSize, 1), 200),
    });
    // BigInt is not JSON-serializable; the cursor is seq, so expose id as string.
    return events.map((event) => ({ ...event, id: event.id.toString() }));
  }

  async listArtifacts(tenantId: string, runId: string, actor: WebsiteAccessActor) {
    await this.get(tenantId, runId, actor);
    const artifacts = await this.prisma.taskArtifact.findMany({
      where: { taskRunId: runId },
      orderBy: { createdAt: 'asc' },
    });
    return artifacts.map((artifact) => ({
      ...artifact,
      sizeBytes: Number(artifact.sizeBytes),
    }));
  }

  async cancel(tenantId: string, runId: string, actor: WebsiteAccessActor): Promise<TaskRun> {
    const run = await this.get(tenantId, runId, actor);
    if (isTerminal(run.executionStatus as TaskStatus)) {
      throw new AppError(ErrorCodes.CONFLICT, 'Task run is already finished', 409);
    }

    const now = new Date();

    if (run.executionStatus === 'PENDING' || run.executionStatus === 'QUEUED') {
      const updated = await this.prisma.taskRun.updateMany({
        where: {
          id: run.id,
          tenantId,
          executionStatus: { in: ['PENDING', 'QUEUED'] },
        },
        data: { executionStatus: 'CANCELLED', cancelRequestedAt: now, completedAt: now },
      });
      if (updated.count === 0) {
        throw new AppError(
          ErrorCodes.INVALID_TASK_TRANSITION,
          'Task run state changed; try again',
          409,
        );
      }

      // Best effort: the job may already be active or gone.
      if (run.taskType === 'SYNC') {
        const syncRun = await this.prisma.syncRun.findFirst({
          where: { taskRunId: run.id },
          orderBy: { startedAt: 'desc' },
        });
        if (syncRun) await this.queues.removeSyncJob(syncRun.id).catch(() => undefined);
      } else {
        await this.queues.removeTaskJob(run.id).catch(() => undefined);
      }

      await this.events.append(run.id, { eventType: 'STATE', message: 'Task cancelled' });
      return this.prisma.taskRun.findUniqueOrThrow({ where: { id: run.id } });
    }

    if (run.executionStatus === 'RUNNING') {
      const updated = await this.prisma.taskRun.updateMany({
        where: { id: run.id, tenantId, executionStatus: 'RUNNING' },
        data: { cancelRequestedAt: now },
      });
      if (updated.count === 0) {
        throw new AppError(
          ErrorCodes.INVALID_TASK_TRANSITION,
          'Task run state changed; try again',
          409,
        );
      }
      // The worker observes this signal and writes the terminal state itself.
      await this.queues.requestCancel(run.id);
      await this.events.append(run.id, {
        level: 'WARN',
        eventType: 'STATE',
        message: 'Cancellation requested',
      });
      return this.prisma.taskRun.findUniqueOrThrow({ where: { id: run.id } });
    }

    throw new AppError(
      ErrorCodes.INVALID_TASK_TRANSITION,
      `Cannot cancel a task run in ${run.executionStatus} state`,
      409,
    );
  }

  async retry(
    tenantId: string,
    runId: string,
    actor: WebsiteAccessActor,
    userId?: string,
  ): Promise<TaskRun> {
    const run = await this.get(tenantId, runId, actor);
    // `get` resolves the website through assertAccess, which rejects archived
    // websites (deletedAt is set), so retries cannot revive deleted work.
    if (!['FAILED', 'TIMED_OUT', 'CANCELLED'].includes(run.executionStatus)) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'Only failed, timed-out or cancelled task runs can be retried',
        409,
      );
    }

    const retried = await this.prisma.taskRun.create({
      data: {
        tenantId: run.tenantId,
        websiteId: run.websiteId,
        scheduleId: run.scheduleId,
        taskTemplateId: run.taskTemplateId,
        taskType: run.taskType,
        triggerType: 'RETRY',
        executionStatus: 'PENDING',
        idempotencyKey: `retry-${randomUUID()}`,
        inputSnapshot: run.inputSnapshot as Prisma.InputJsonValue,
        normalizedSpec:
          run.normalizedSpec === null
            ? undefined
            : (run.normalizedSpec as Prisma.InputJsonValue),
        createdBy: userId ?? run.createdBy,
        attempt: 1,
        parentRunId: run.id,
      },
    });

    return this.enqueueRun(retried);
  }

  /**
   * Shared rule set for manual tasks and automation schedules: the template's
   * required capabilities must exist on the website type, and SYNC templates
   * need an existing remote connection.
   */
  async assertTemplateForWebsite(
    template: TaskTemplate,
    website: Pick<Website, 'id' | 'websiteType'>,
  ): Promise<void> {
    this.assertCapabilities(template, website.websiteType as WebsiteType);
    if (template.taskCategory === 'SYNC') {
      const connection = await this.prisma.websiteConnection.findUnique({
        where: { websiteId: website.id },
      });
      if (!connection) {
        throw new AppError(
          ErrorCodes.CONFLICT,
          'A remote connection is required before running a sync task',
          409,
        );
      }
    }
  }

  private assertCapabilities(template: TaskTemplate, websiteType: WebsiteType): void {
    const capabilities = capabilitiesFor(websiteType) as unknown as Record<string, boolean>;
    const missing = template.requiredCapabilities.filter(
      (capability) => capabilities[capability] !== true,
    );
    if (missing.length > 0) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Task template is not supported by this website type',
        400,
        { missingCapabilities: missing },
      );
    }
  }
}
