import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { TaskRun } from '@aiwm/database';
import type { AppConfig, TaskCategory, TaskStatus } from '@aiwm/shared';
import {
  cancelChannel,
  isTerminal,
  TASK_QUEUE,
  type TaskJobData,
} from '@aiwm/task-engine';
import { APP_CONFIG } from '../config/config.module.js';
import { WORKER_PROFILE_SET, type WorkerProfile } from '../config/worker-profiles.js';
import { PrismaService } from '../database/prisma.service.js';
import { appendEvent, failurePayload, instructionFromSnapshot, transition } from './task-lifecycle.js';
import {
  cancelLinkedSyncRuns,
  finalizeFailedJob,
  isFinalAttemptAfterFailure,
  isFinalAttemptInProcessor,
  type FailureFinalizerPrisma,
} from './job-failure.js';

const STUB_DELAY_MS = 50;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

type TaskHandler = (run: TaskRun) => Promise<void>;

@Injectable()
export class TaskWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskWorkerService.name);
  private readonly handlers: Partial<Record<TaskCategory, TaskHandler>> = {
    CUSTOM: (run) => this.handleCustomTask(run),
  };

  private workerConnection?: Redis;
  private commandConnection?: Redis;
  private worker?: Worker<TaskJobData>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WORKER_PROFILE_SET) private readonly profiles: WorkerProfile[],
  ) {}

  onModuleInit(): void {
    if (!this.profiles.includes('agent') && !this.profiles.includes('sync')) {
      this.logger.log('Task profile disabled; task consumer not started');
      return;
    }
    this.workerConnection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    this.commandConnection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    this.worker = new Worker<TaskJobData>(TASK_QUEUE, async (job) => this.handle(job), {
      connection: this.workerConnection,
      concurrency: 2,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(`Task job ${job?.id ?? 'unknown'} failed: ${error.message}`, error.stack);
      if (job && isFinalAttemptAfterFailure(job)) {
        void finalizeFailedJob(
          this.prisma as unknown as FailureFinalizerPrisma,
          job,
          error,
        ).catch((finalizeError: unknown) => {
          this.logger.error(
            `Could not finalize failed task job ${job.id ?? 'unknown'}: ${
              finalizeError instanceof Error ? finalizeError.message : String(finalizeError)
            }`,
          );
        });
      }
    });
    this.logger.log(`Task worker listening on "${TASK_QUEUE}"`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    this.workerConnection?.disconnect();
    this.commandConnection?.disconnect();
  }

  private async handle(job: Job<TaskJobData>): Promise<void> {
    let run = await this.prisma.taskRun.findUnique({ where: { id: job.data.taskRunId } });
    if (!run || isTerminal(run.executionStatus as TaskStatus)) return;

    const runId = run.id;

    if (await this.isCancelRequested(runId)) {
      await this.cancelRun(run);
      return;
    }

    if (run.executionStatus === 'PENDING') {
      // The job may be delivered before the producer flips PENDING -> QUEUED.
      // Do the guarded transition here instead of silently dropping the job.
      const queued = await transition(this.prisma, runId, 'PENDING', 'QUEUED');
      if (!queued) {
        run = await this.prisma.taskRun.findUnique({ where: { id: runId } });
        if (!run || isTerminal(run.executionStatus as TaskStatus)) return;
      } else {
        run = await this.prisma.taskRun.findUniqueOrThrow({ where: { id: runId } });
      }
    }

    if (run.executionStatus === 'QUEUED') {
      const started = await transition(this.prisma, runId, 'QUEUED', 'RUNNING');
      if (!started) return;
      await appendEvent(this.prisma, runId, { eventType: 'STATE', message: 'Task started' });
    } else if (run.executionStatus === 'RUNNING') {
      // A previous attempt failed retryably and kept the run RUNNING. Only the
      // BullMQ retry may resume it; a fresh delivery of an in-flight run is a
      // duplicate and must not execute the handler twice.
      if (job.attemptsMade < 1) {
        this.logger.warn(`Task run ${runId} is already RUNNING; skipping duplicate delivery`);
        return;
      }
      await appendEvent(this.prisma, runId, {
        eventType: 'STATE',
        message: `Resuming task run after retry (attempt ${job.attemptsMade + 1})`,
      });
    } else {
      return;
    }

    try {
      const handler = this.handlers[run.taskType];
      if (handler) await handler(run);
      else await this.handleUnsupportedTask(run);
    } catch (error) {
      await this.handleHandlerError(run, job, error);
      return;
    }

    if (await this.isCancelRequested(runId)) {
      await this.prisma.taskRun.updateMany({
        where: { id: runId, executionStatus: 'RUNNING' },
        data: { cancelRequestedAt: new Date() },
      });
      const cancelled = await transition(this.prisma, runId, 'RUNNING', 'CANCELLED');
      if (cancelled) {
        await cancelLinkedSyncRuns(this.prisma, runId);
        await appendEvent(this.prisma, runId, { eventType: 'STATE', message: 'Task cancelled' });
      }
    }
  }

  private async handleHandlerError(run: TaskRun, job: Job<TaskJobData>, error: unknown): Promise<void> {
    const failure = failurePayload(error);
    const finalAttempt = isFinalAttemptInProcessor(job);

    if (failure.retryable && !finalAttempt) {
      // Keep RUNNING: RUNNING → QUEUED is not a legal transition. BullMQ owns
      // the retry; the next attempt resumes the run without transitioning.
      await appendEvent(this.prisma, run.id, {
        level: 'WARN',
        eventType: 'ERROR',
        message: `Retryable failure: ${failure.message}`,
        payload: failure,
      });
      throw error;
    }

    await appendEvent(this.prisma, run.id, {
      level: 'ERROR',
      eventType: 'ERROR',
      message: failure.message,
      payload: failure,
    });
    const failed = await transition(this.prisma, run.id, 'RUNNING', 'FAILED', { error: failure });
    if (failed) {
      if (run.taskType === 'SYNC') await cancelLinkedSyncRuns(this.prisma, run.id).catch(() => undefined);
      await appendEvent(this.prisma, run.id, {
        eventType: 'STATE',
        message: finalAttempt && failure.retryable ? 'Task failed after retries were exhausted' : 'Task failed',
        payload: failure,
      });
    }
    if (failure.retryable) throw error;
  }

  private async cancelRun(run: TaskRun): Promise<void> {
    const now = new Date();
    const from = run.executionStatus as TaskStatus;
    await this.prisma.taskRun.updateMany({
      where: { id: run.id },
      data: { cancelRequestedAt: now },
    });
    if (from !== 'PENDING' && from !== 'QUEUED' && from !== 'RUNNING') return;

    const cancelled = await transition(this.prisma, run.id, from, 'CANCELLED', {
      cancelRequestedAt: now,
    });
    if (cancelled) {
      if (run.taskType === 'SYNC') await cancelLinkedSyncRuns(this.prisma, run.id).catch(() => undefined);
      await appendEvent(this.prisma, run.id, {
        eventType: 'STATE',
        message: 'Task cancelled before execution',
      });
    }
  }

  private async handleCustomTask(run: TaskRun): Promise<void> {
    const instruction = instructionFromSnapshot(run.inputSnapshot) ?? null;
    await appendEvent(this.prisma, run.id, {
      eventType: 'STEP',
      message: 'Executing stub task',
      payload: { instruction },
    });
    await delay(STUB_DELAY_MS);

    const resultSummary = { message: 'Stub task completed', instruction };
    const succeeded = await transition(this.prisma, run.id, 'RUNNING', 'SUCCEEDED', {
      resultSummary,
    });
    if (succeeded) {
      await appendEvent(this.prisma, run.id, {
        eventType: 'STATE',
        message: 'Task succeeded',
        payload: resultSummary,
      });
    }
  }

  private async handleUnsupportedTask(run: TaskRun): Promise<void> {
    const payload = {
      code: 'NOT_IMPLEMENTED',
      message: `Handler for ${run.taskType} arrives in a later milestone`,
    };
    await appendEvent(this.prisma, run.id, {
      level: 'ERROR',
      eventType: 'ERROR',
      message: payload.message,
      payload,
    });
    const failed = await transition(this.prisma, run.id, 'RUNNING', 'FAILED', { error: payload });
    if (failed) {
      await appendEvent(this.prisma, run.id, {
        eventType: 'STATE',
        message: 'Task failed',
        payload,
      });
    }
  }

  private async isCancelRequested(taskRunId: string): Promise<boolean> {
    if (!this.commandConnection) return false;
    try {
      return (await this.commandConnection.exists(cancelChannel(taskRunId))) === 1;
    } catch (error) {
      this.logger.warn(
        `Could not check cancellation for task run ${taskRunId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }
}
