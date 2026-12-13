import type { TaskStatus } from '@aiwm/shared';
import {
  appendEvent,
  failurePayload,
  transition,
  type FailurePayload,
  type TaskLifecyclePrisma,
} from './task-lifecycle.js';

export interface FailedJobData {
  taskRunId?: string;
  syncRunId?: string;
}

export interface FailedJobLike {
  data: FailedJobData;
  attemptsMade: number;
  opts: { attempts?: number };
}

/**
 * Attempt check inside the processor: BullMQ increments attemptsMade after the
 * processor throws, so the current attempt is attemptsMade + 1.
 */
export function isFinalAttemptInProcessor(job: FailedJobLike): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/** Attempt check inside the BullMQ "failed" listener (already incremented). */
export function isFinalAttemptAfterFailure(job: FailedJobLike): boolean {
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}

export interface FailureFinalizerPrisma extends TaskLifecyclePrisma {
  taskRun: TaskLifecyclePrisma['taskRun'] & {
    findUnique(args: {
      where: { id: string };
    }): Promise<{ id: string; executionStatus: TaskStatus } | null>;
  };
  syncRun: {
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
}

const ACTIVE_SYNC_STATUSES = ['PENDING', 'RUNNING'];

/**
 * Final safety net for exhausted jobs: if BullMQ will not retry again, no
 * other writer will ever move the TaskRun, so finalize RUNNING -> FAILED with
 * the error payload and reconcile its SyncRun. Guarded updates make it safe to
 * call from both the processor catch block and the worker "failed" listener.
 */
export async function finalizeFailedJob(
  prisma: FailureFinalizerPrisma,
  job: FailedJobLike,
  error: unknown,
): Promise<FailurePayload | null> {
  const failure = failurePayload(error);
  const { taskRunId, syncRunId } = job.data;
  let effectiveStatus: TaskStatus | undefined;

  if (taskRunId) {
    const run = await prisma.taskRun.findUnique({ where: { id: taskRunId } });
    if (run) {
      effectiveStatus = run.executionStatus;
      if (run.executionStatus === 'RUNNING') {
        const failed = await transition(prisma, taskRunId, 'RUNNING', 'FAILED', {
          error: failure,
        });
        if (failed) {
          effectiveStatus = 'FAILED';
          await appendEvent(prisma, taskRunId, {
            level: 'ERROR',
            eventType: 'STATE',
            message: 'Task failed after retries were exhausted',
            payload: failure,
          });
        } else {
          // A concurrent writer moved the run; trust the database state.
          effectiveStatus = (await prisma.taskRun.findUnique({ where: { id: taskRunId } }))
            ?.executionStatus;
        }
      }
      if (effectiveStatus === 'CANCELLED') {
        await prisma.syncRun.updateMany({
          where: {
            taskRunId,
            status: { in: [...ACTIVE_SYNC_STATUSES, 'FAILED', 'COMPLETED'] },
          },
          data: { status: 'CANCELLED', finishedAt: new Date() },
        });
      } else if (effectiveStatus !== 'SUCCEEDED') {
        await prisma.syncRun.updateMany({
          where: { taskRunId, status: { in: ACTIVE_SYNC_STATUSES } },
          data: { status: 'FAILED', finishedAt: new Date(), error: failure },
        });
      }
    }
  }

  if (syncRunId && effectiveStatus !== 'CANCELLED' && effectiveStatus !== 'SUCCEEDED') {
    await prisma.syncRun.updateMany({
      where: { id: syncRunId, status: { in: ACTIVE_SYNC_STATUSES } },
      data: { status: 'FAILED', finishedAt: new Date(), error: failure },
    });
  }

  return failure;
}

/** Cancels the SyncRun linked to a cancelled TaskRun (worker-side reconciliation). */
export async function cancelLinkedSyncRuns(
  prisma: Pick<FailureFinalizerPrisma, 'syncRun'>,
  taskRunId: string,
): Promise<void> {
  await prisma.syncRun.updateMany({
    where: {
      taskRunId,
      status: { in: [...ACTIVE_SYNC_STATUSES, 'FAILED', 'COMPLETED'] },
    },
    data: { status: 'CANCELLED', finishedAt: new Date() },
  });
}
