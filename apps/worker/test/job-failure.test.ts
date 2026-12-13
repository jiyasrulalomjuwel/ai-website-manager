import { describe, expect, it } from 'vitest';
import type { TaskStatus } from '@aiwm/shared';
import {
  cancelLinkedSyncRuns,
  finalizeFailedJob,
  isFinalAttemptAfterFailure,
  isFinalAttemptInProcessor,
  type FailureFinalizerPrisma,
} from '../src/tasks/job-failure.js';
import type { TaskRunEventRecord } from '../src/tasks/task-lifecycle.js';

interface SyncUpdate {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

function createFakePrisma(initialStatus: TaskStatus = 'RUNNING') {
  const events: TaskRunEventRecord[] = [];
  const runs = new Map<string, { status: TaskStatus }>([['run-1', { status: initialStatus }]]);
  const syncUpdates: SyncUpdate[] = [];

  const prisma = {
    taskRun: {
      async findUnique({ where }: { where: { id: string } }) {
        const run = runs.get(where.id);
        return run ? { id: where.id, executionStatus: run.status } : null;
      },
      async updateMany({
        where,
        data,
      }: {
        where: { id: string; executionStatus: TaskStatus };
        data: Record<string, unknown>;
      }) {
        const run = runs.get(where.id);
        if (!run || run.status !== where.executionStatus) return { count: 0 };
        run.status = data.executionStatus as TaskStatus;
        return { count: 1 };
      },
    },
    taskRunEvent: {
      async aggregate() {
        return { _max: { seq: events.length === 0 ? null : events.length } };
      },
      async create({ data }: { data: TaskRunEventRecord }) {
        events.push(data);
        return data;
      },
    },
    syncRun: {
      async updateMany({ where, data }: SyncUpdate) {
        syncUpdates.push({ where, data });
        return { count: 1 };
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(prisma);
    },
  };

  return { prisma: prisma as unknown as FailureFinalizerPrisma, runs, events, syncUpdates };
}

const job = (attemptsMade: number, attempts = 3) => ({
  data: { taskRunId: 'run-1', syncRunId: 'sync-1' },
  attemptsMade,
  opts: { attempts },
});

describe('attempt helpers', () => {
  it('detects the final attempt in the processor and in the failed listener', () => {
    expect(isFinalAttemptInProcessor(job(0))).toBe(false);
    expect(isFinalAttemptInProcessor(job(2))).toBe(true);
    expect(isFinalAttemptAfterFailure(job(2))).toBe(false);
    expect(isFinalAttemptAfterFailure(job(3))).toBe(true);
  });
});

describe('finalizeFailedJob', () => {
  it('moves an exhausted RUNNING run to FAILED and reconciles its sync run', async () => {
    const { prisma, runs, events, syncUpdates } = createFakePrisma('RUNNING');

    const failure = await finalizeFailedJob(
      prisma,
      job(3),
      Object.assign(new Error('auth rejected'), { code: 'AUTH_FAILED' }),
    );

    expect(failure).toEqual({ code: 'AUTH_FAILED', message: 'auth rejected', retryable: false });
    expect(runs.get('run-1')?.status).toBe('FAILED');
    expect(events.some((event) => event.message.includes('retries were exhausted'))).toBe(true);
    expect(syncUpdates).toHaveLength(2);
    expect(syncUpdates[0]?.data).toMatchObject({ status: 'FAILED' });
    expect(syncUpdates[1]?.where).toMatchObject({ id: 'sync-1' });
  });

  it('never overwrites a terminal run', async () => {
    const { prisma, runs, syncUpdates } = createFakePrisma('SUCCEEDED');

    await finalizeFailedJob(prisma, job(3), new Error('late failure'));

    expect(runs.get('run-1')?.status).toBe('SUCCEEDED');
    expect(syncUpdates).toHaveLength(0);
  });

  it('cancels linked sync runs when the task run is cancelled', async () => {
    const { prisma, syncUpdates } = createFakePrisma('CANCELLED');

    await finalizeFailedJob(prisma, job(3), new Error('cancelled'));

    expect(syncUpdates[0]?.data).toMatchObject({ status: 'CANCELLED' });
  });

  it('marks a standalone sync run failed', async () => {
    const { prisma, syncUpdates } = createFakePrisma('SUCCEEDED');

    await finalizeFailedJob(
      prisma,
      { data: { syncRunId: 'sync-1' }, attemptsMade: 3, opts: { attempts: 3 } },
      new Error('worker died'),
    );

    expect(syncUpdates).toHaveLength(1);
    expect(syncUpdates[0]?.where).toMatchObject({ id: 'sync-1' });
    expect(syncUpdates[0]?.data).toMatchObject({ status: 'FAILED' });
  });
});

describe('cancelLinkedSyncRuns', () => {
  it('cancels active and failed sync runs for the task run', async () => {
    const { prisma, syncUpdates } = createFakePrisma();

    await cancelLinkedSyncRuns(prisma, 'run-1');

    expect(syncUpdates[0]?.where).toMatchObject({ taskRunId: 'run-1' });
    expect(syncUpdates[0]?.data).toMatchObject({ status: 'CANCELLED' });
  });
});
