import { describe, expect, it } from 'vitest';
import type { TaskStatus } from '@aiwm/shared';
import {
  appendEvent,
  failurePayload,
  transition,
  type TaskLifecyclePrisma,
  type TaskLifecycleTransaction,
  type TaskRunEventRecord,
} from '../src/tasks/task-lifecycle.js';

interface FakeRun {
  status: TaskStatus;
  data: Record<string, unknown>;
}

interface FakeOptions {
  initialStatus?: TaskStatus;
  failFirstCreateWith?: unknown;
}

function createFakePrisma(options: FakeOptions = {}) {
  const events: TaskRunEventRecord[] = [];
  const runs = new Map<string, FakeRun>([
    ['run-1', { status: options.initialStatus ?? 'QUEUED', data: {} }],
  ]);
  let createCalls = 0;

  const tx: TaskLifecycleTransaction = {
    taskRunEvent: {
      async aggregate({ where }) {
        const max = events
          .filter((event) => event.taskRunId === where.taskRunId)
          .reduce((highest, event) => Math.max(highest, event.seq), 0);
        return { _max: { seq: max === 0 ? null : max } };
      },
      async create({ data }) {
        createCalls += 1;
        if (createCalls === 1 && options.failFirstCreateWith !== undefined) {
          throw options.failFirstCreateWith;
        }
        if (events.some((event) => event.taskRunId === data.taskRunId && event.seq === data.seq)) {
          throw Object.assign(new Error('Unique constraint failed on (task_run_id, seq)'), {
            code: 'P2002',
          });
        }
        events.push(data);
        return { id: BigInt(events.length), ...data };
      },
    },
    taskRun: {
      async updateMany({ where, data }) {
        const run = runs.get(where.id);
        if (!run || run.status !== where.executionStatus) return { count: 0 };
        run.status = data.executionStatus as TaskStatus;
        run.data = { ...run.data, ...data };
        return { count: 1 };
      },
    },
  };

  // `txImpl` + a `this`-dependent $transaction mirror real Prisma, which
  // breaks if the method is detached from the client.
  const prisma = {
    taskRunEvent: tx.taskRunEvent,
    taskRun: tx.taskRun,
    txImpl: tx,
    async $transaction<T>(
      this: { txImpl: TaskLifecycleTransaction },
      fn: (inner: TaskLifecycleTransaction) => Promise<T>,
    ): Promise<T> {
      return fn(this.txImpl);
    },
  } as unknown as TaskLifecyclePrisma;

  return { prisma, events, runs };
}

describe('failurePayload', () => {
  it('marks transient network codes retryable', () => {
    const payload = failurePayload(Object.assign(new Error('socket timeout'), { code: 'ETIMEDOUT' }));
    expect(payload).toEqual({ code: 'ETIMEDOUT', message: 'socket timeout', retryable: true });
  });

  it('marks permanent codes non-retryable', () => {
    const payload = failurePayload(
      Object.assign(new Error('invalid input'), { code: 'VALIDATION_FAILED' }),
    );
    expect(payload).toEqual({ code: 'VALIDATION_FAILED', message: 'invalid input', retryable: false });
  });

  it('honors an explicit retryable flag', () => {
    const payload = failurePayload({ code: 'CUSTOM', retryable: false });
    expect(payload).toEqual({ code: 'CUSTOM', message: 'Task failed', retryable: false });
  });

  it('defaults unknown errors to retryable with a fallback code', () => {
    const payload = failurePayload(new Error('boom'));
    expect(payload).toEqual({ code: 'TASK_FAILED', message: 'boom', retryable: true });
  });
});

describe('appendEvent', () => {
  it('assigns a monotonic seq per run and defaults the level to INFO', async () => {
    const { prisma, events } = createFakePrisma();

    await appendEvent(prisma, 'run-1', { eventType: 'STEP', message: 'one' });
    await appendEvent(prisma, 'run-1', { eventType: 'STEP', message: 'two', level: 'WARN' });
    await appendEvent(prisma, 'run-1', { eventType: 'STATE', message: 'three' });

    expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(events.map((event) => event.level)).toEqual(['INFO', 'WARN', 'INFO']);
    expect(events[0]).not.toHaveProperty('payload');
  });

  it('retries once after a unique (taskRunId, seq) collision', async () => {
    const { prisma, events } = createFakePrisma({
      failFirstCreateWith: Object.assign(new Error('unique'), { code: 'P2002' }),
    });

    await appendEvent(prisma, 'run-1', {
      eventType: 'ERROR',
      message: 'first attempt collided',
      payload: { attempt: 1 },
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      taskRunId: 'run-1',
      seq: 1,
      eventType: 'ERROR',
      payload: { attempt: 1 },
    });
  });

  it('rethrows non-unique failures', async () => {
    const { prisma } = createFakePrisma({
      failFirstCreateWith: Object.assign(new Error('connection lost'), { code: 'ECONNRESET' }),
    });

    await expect(
      appendEvent(prisma, 'run-1', { eventType: 'STEP', message: 'nope' }),
    ).rejects.toThrow('connection lost');
  });
});

describe('transition', () => {
  it('moves a run when the guarded status matches and records startedAt', async () => {
    const { prisma, runs } = createFakePrisma({ initialStatus: 'QUEUED' });

    const moved = await transition(prisma, 'run-1', 'QUEUED', 'RUNNING');

    expect(moved).toBe(true);
    const run = runs.get('run-1');
    expect(run?.status).toBe('RUNNING');
    expect(run?.data.startedAt).toBeInstanceOf(Date);
  });

  it('returns false when another writer already moved the run', async () => {
    const { prisma } = createFakePrisma({ initialStatus: 'QUEUED' });

    expect(await transition(prisma, 'run-1', 'QUEUED', 'RUNNING')).toBe(true);
    expect(await transition(prisma, 'run-1', 'QUEUED', 'RUNNING')).toBe(false);
  });

  it('merges extra data and stamps completedAt on terminal transitions', async () => {
    const { prisma, runs } = createFakePrisma({ initialStatus: 'RUNNING' });

    const moved = await transition(prisma, 'run-1', 'RUNNING', 'SUCCEEDED', {
      resultSummary: { ok: true },
    });

    expect(moved).toBe(true);
    const run = runs.get('run-1');
    expect(run?.status).toBe('SUCCEEDED');
    expect(run?.data.resultSummary).toEqual({ ok: true });
    expect(run?.data.completedAt).toBeInstanceOf(Date);
  });

  it('rejects transitions the state machine forbids', async () => {
    const { prisma } = createFakePrisma({ initialStatus: 'RUNNING' });

    await expect(transition(prisma, 'run-1', 'RUNNING', 'QUEUED')).rejects.toThrow(
      /Invalid task transition/,
    );
  });
});
