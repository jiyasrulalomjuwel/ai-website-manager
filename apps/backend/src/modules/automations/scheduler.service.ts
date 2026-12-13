import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@aiwm/database';
import { computeNextRun } from '@aiwm/task-engine';
import { PrismaService } from '../../database/prisma.service.js';
import { buildScheduledRunData, TasksService } from '../tasks/tasks.service.js';

export interface DispatchReport {
  dispatched: number;
  created: string[];
  skipped: number;
  paused: number;
  misfired: number;
}

const DISPATCH_INTERVAL_MS = 60_000;

function misfireGraceMs(): number {
  const parsed = Number(process.env.SCHEDULER_MISFIRE_GRACE_MS);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 5 * 60_000;
}

const MISFIRE_GRACE_MS = misfireGraceMs();
const ACTIVE_RUN_STATUSES = ['PENDING', 'QUEUED', 'RUNNING', 'WAITING_APPROVAL'] as const;

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit(): void {
    // Tests call dispatchDue() directly; never start a timer under vitest.
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.runTick().catch((error: unknown) => {
        this.logger.error(
          `Scheduler tick failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }, DISPATCH_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One scheduler tick: dispatch due schedules, then reconcile orphaned runs. */
  async runTick(): Promise<void> {
    await this.dispatchDue();
    await this.tasks.reconcilePendingRuns();
  }

  /**
   * Claims due schedules with FOR UPDATE SKIP LOCKED, creates one run per due
   * schedule and advances next_run_at. Runs are enqueued after the commit.
   *
   * Schedules blocked by an active run are excluded in SQL (NOT EXISTS) so
   * they cannot fill the 50-row batch and starve other due schedules.
   * Runs more than the misfire grace late are skipped with a MISFIRE event
   * instead of executing, and nextRunAt is realigned to the future.
   */
  async dispatchDue(): Promise<DispatchReport> {
    const report: DispatchReport = {
      dispatched: 0,
      created: [],
      skipped: 0,
      paused: 0,
      misfired: 0,
    };

    const createdIds = await this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const due = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT s.id FROM automation_schedules s
          WHERE s.enabled = true AND s.next_run_at IS NOT NULL AND s.next_run_at <= now()
            AND NOT EXISTS (
              SELECT 1 FROM task_runs r
              WHERE r.schedule_id = s.id
                AND r.execution_status IN ('PENDING', 'QUEUED', 'RUNNING', 'WAITING_APPROVAL')
            )
          ORDER BY s.next_run_at ASC
          LIMIT 50
          FOR UPDATE SKIP LOCKED
        `);

        const ids: string[] = [];
        for (const row of due) {
          const schedule = await tx.automationSchedule.findUnique({
            where: { id: row.id },
            include: { taskTemplate: true, website: true },
          });
          if (!schedule) continue;

          const scheduledFor = schedule.nextRunAt ?? now;

          if (schedule.website.status !== 'ACTIVE') {
            await tx.automationSchedule.update({
              where: { id: schedule.id },
              data: { enabled: false, pausedReason: 'Website is not active' },
            });
            report.paused += 1;
            continue;
          }

          const activeRun = await tx.taskRun.findFirst({
            where: { scheduleId: schedule.id, executionStatus: { in: [...ACTIVE_RUN_STATUSES] } },
            select: { id: true },
          });
          if (activeRun) {
            report.skipped += 1;
            continue;
          }

          const nextRunAt = await computeNextRun(
            {
              scheduleType: schedule.scheduleType,
              cronExpression: schedule.cronExpression,
              runAt: schedule.runAt,
              timezone: schedule.timezone,
            },
            now,
          ).catch(async () => {
            await tx.automationSchedule.update({
              where: { id: schedule.id },
              data: { enabled: false, pausedReason: 'Invalid schedule configuration' },
            });
            return undefined;
          });
          if (nextRunAt === undefined) {
            report.paused += 1;
            continue;
          }

          const advanced = {
            nextRunAt,
            lastRunAt: now,
            ...(nextRunAt === null ? { enabled: false } : {}),
          };

          if (now.getTime() - scheduledFor.getTime() > MISFIRE_GRACE_MS) {
            await tx.automationSchedule.update({
              where: { id: schedule.id },
              data: advanced,
            });
            await this.recordMisfire(tx, schedule, scheduledFor, now);
            report.misfired += 1;
            report.skipped += 1;
            continue;
          }

          // The unique (schedule_id, scheduled_for) index is the final guard;
          // checking first avoids aborting the transaction on a constraint error.
          const duplicate = await tx.taskRun.findFirst({
            where: { scheduleId: schedule.id, scheduledFor },
            select: { id: true },
          });
          if (duplicate) {
            await tx.automationSchedule.update({
              where: { id: schedule.id },
              data: advanced,
            });
            report.skipped += 1;
            continue;
          }

          const run = await tx.taskRun.create({
            data: buildScheduledRunData(schedule, {
              scheduledFor,
              triggerType: 'SCHEDULE',
              idempotencyKey: `schedule-${schedule.id}-${scheduledFor.toISOString()}`,
            }),
          });

          await tx.automationSchedule.update({
            where: { id: schedule.id },
            data: advanced,
          });

          ids.push(run.id);
          report.dispatched += 1;
        }
        return ids;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );

    for (const runId of createdIds) {
      const run = await this.prisma.taskRun.findUnique({ where: { id: runId } });
      if (!run) continue;
      await this.tasks.enqueueRun(run);
      report.created.push(runId);
    }

    return report;
  }

  /**
   * Records a skipped late occurrence. If a run already exists for the same
   * (schedule, scheduledFor), the event is appended to its history; otherwise
   * a REJECTED run is created so the misfire is visible in run history without
   * ever being enqueued.
   */
  private async recordMisfire(
    tx: Prisma.TransactionClient,
    schedule: { id: string; tenantId: string },
    scheduledFor: Date,
    detectedAt: Date,
  ): Promise<void> {
    const message = `Misfire: skipped occurrence more than ${Math.round(
      MISFIRE_GRACE_MS / 60_000,
    )} minutes late`;
    const payload = {
      code: 'MISFIRE',
      scheduleId: schedule.id,
      scheduledFor,
      detectedAt,
    } as Prisma.InputJsonValue;

    const existing = await tx.taskRun.findFirst({
      where: { scheduleId: schedule.id, scheduledFor },
      select: { id: true },
    });
    if (existing) {
      const aggregate = await tx.taskRunEvent.aggregate({
        where: { taskRunId: existing.id },
        _max: { seq: true },
      });
      await tx.taskRunEvent.create({
        data: {
          taskRunId: existing.id,
          seq: (aggregate._max.seq ?? 0) + 1,
          level: 'WARN',
          eventType: 'STATE',
          message,
          payload,
        },
      });
      return;
    }

    const scheduleWithTemplate = await tx.automationSchedule.findUniqueOrThrow({
      where: { id: schedule.id },
      include: { taskTemplate: true },
    });
    const run = await tx.taskRun.create({
      data: {
        ...buildScheduledRunData(scheduleWithTemplate, {
          scheduledFor,
          triggerType: 'SCHEDULE',
          idempotencyKey: `misfire-${schedule.id}-${scheduledFor.toISOString()}`,
        }),
        executionStatus: 'REJECTED',
        error: payload,
        completedAt: detectedAt,
      },
    });
    await tx.taskRunEvent.create({
      data: {
        taskRunId: run.id,
        seq: 1,
        level: 'WARN',
        eventType: 'STATE',
        message,
        payload,
      },
    });
  }
}
