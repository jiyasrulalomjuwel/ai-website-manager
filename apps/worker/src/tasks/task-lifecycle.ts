import type { Prisma } from '@aiwm/database';
import type { TaskStatus } from '@aiwm/shared';
import { assertTransition, isRetryableError, isTerminal } from '@aiwm/task-engine';

export type TaskEventLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface TaskEventInput {
  level?: TaskEventLevel;
  eventType: string;
  message: string;
  payload?: unknown;
}

export interface FailurePayload {
  code: string;
  message: string;
  retryable: boolean;
}

export interface TaskRunEventRecord {
  taskRunId: string;
  seq: number;
  level: TaskEventLevel;
  eventType: string;
  message: string;
  payload?: Prisma.InputJsonValue;
}

/**
 * Minimal structural view of the Prisma client used by the lifecycle helpers.
 * Keeping it narrow lets unit tests run against an in-memory fake while the
 * real PrismaService satisfies it in production.
 */
export interface TaskLifecycleTransaction {
  taskRunEvent: {
    aggregate(args: {
      where: { taskRunId: string };
      _max: { seq: true };
    }): Promise<{ _max: { seq: number | null } }>;
    create(args: { data: TaskRunEventRecord }): Promise<unknown>;
  };
  taskRun: {
    updateMany(args: {
      where: { id: string; executionStatus: TaskStatus };
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
}

export interface TaskLifecyclePrisma extends TaskLifecycleTransaction {
  // Prisma's $transaction is overloaded (array + callback forms), which no
  // single generic signature can structurally match. Keep it loose here and
  // narrow it where it is actually invoked.
  $transaction: unknown;
}

type TransactionRunner = <T>(fn: (tx: TaskLifecycleTransaction) => Promise<T>) => Promise<T>;

const UNIQUE_VIOLATION = 'P2002';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

/**
 * Append an event to a run's history. The seq is computed as max+1 inside a
 * transaction; a concurrent writer can still win the race, so a unique
 * violation on (taskRunId, seq) is retried exactly once.
 */
export async function appendEvent(
  prisma: TaskLifecyclePrisma,
  taskRunId: string,
  event: TaskEventInput,
): Promise<void> {
  const write = async (): Promise<void> => {
    // Call $transaction as a method of the client: extracting it into a local
    // variable loses `this` and breaks Prisma's internal engine access.
    await (prisma.$transaction as unknown as TransactionRunner)(async (tx) => {
      const aggregate = await tx.taskRunEvent.aggregate({
        where: { taskRunId },
        _max: { seq: true },
      });
      const seq = (aggregate._max.seq ?? 0) + 1;
      await tx.taskRunEvent.create({
        data: {
          taskRunId,
          seq,
          level: event.level ?? 'INFO',
          eventType: event.eventType,
          message: event.message,
          ...(event.payload === undefined
            ? {}
            : { payload: event.payload as Prisma.InputJsonValue }),
        },
      });
    });
  };

  try {
    await write();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    await write();
  }
}

/**
 * Guarded state transition: validates against the shared state machine and
 * only updates when the run is still in `from`. Returns false when another
 * worker (or the API) already moved the run, meaning the caller must stop.
 */
export async function transition(
  prisma: Pick<TaskLifecyclePrisma, 'taskRun'>,
  taskRunId: string,
  from: TaskStatus,
  to: TaskStatus,
  extraData: Record<string, unknown> = {},
): Promise<boolean> {
  assertTransition(from, to);

  const now = new Date();
  const data: Record<string, unknown> = { executionStatus: to, ...extraData };
  if (to === 'RUNNING' && data.startedAt === undefined) data.startedAt = now;
  if (isTerminal(to) && data.completedAt === undefined) data.completedAt = now;

  const result = await prisma.taskRun.updateMany({
    where: { id: taskRunId, executionStatus: from },
    data,
  });
  return result.count === 1;
}

/** Connector failures that are configuration/permission problems, never retried. */
const NON_RETRYABLE_CONNECTOR_CODES = new Set([
  'AUTH_FAILED',
  'HOST_KEY_MISMATCH',
  'ROOT_NOT_FOUND',
  'READ_DENIED',
  'WRITE_DENIED',
  'PROTOCOL_ERROR',
  'PRIVATE_HOST_BLOCKED',
  'CONNECTION_NOT_VERIFIED',
]);

/** Connector failures that are transient network problems and should retry. */
const RETRYABLE_CONNECTOR_CODES = new Set(['DNS_FAILURE', 'TCP_TIMEOUT']);

/** Normalize an unknown thrown value into the persisted task error shape. */
export function failurePayload(error: unknown): FailurePayload {
  const rawCode =
    typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  const code = typeof rawCode === 'string' ? rawCode : 'TASK_FAILED';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Task failed';
  const explicitRetryable =
    typeof error === 'object' && error !== null
      ? (error as { retryable?: unknown }).retryable
      : undefined;
  const retryable =
    typeof explicitRetryable === 'boolean'
      ? explicitRetryable
      : NON_RETRYABLE_CONNECTOR_CODES.has(code)
        ? false
        : RETRYABLE_CONNECTOR_CODES.has(code)
          ? true
          : isRetryableError(error);
  return { code, message, retryable };
}

/** Read the immutable original instruction from a run's input snapshot. */
export function instructionFromSnapshot(snapshot: unknown): string | undefined {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return undefined;
  const instruction = (snapshot as Record<string, unknown>).instruction;
  return typeof instruction === 'string' ? instruction : undefined;
}
