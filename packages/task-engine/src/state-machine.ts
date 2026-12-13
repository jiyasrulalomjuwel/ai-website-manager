import type { TaskStatus } from '@aiwm/shared';

/**
 * Authoritative task-run state machine. Every transition in the system goes
 * through this table; workers must use the guarded DB update in addition.
 */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  PENDING: ['QUEUED', 'REJECTED', 'CANCELLED'],
  QUEUED: ['RUNNING', 'CANCELLED', 'FAILED'],
  RUNNING: ['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'WAITING_APPROVAL'],
  WAITING_APPROVAL: ['SUCCEEDED', 'REJECTED', 'FAILED'],
  SUCCEEDED: [],
  FAILED: [],
  TIMED_OUT: [],
  CANCELLED: [],
  REJECTED: [],
};

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = [
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'REJECTED',
];

export class TaskTransitionError extends Error {
  readonly code = 'INVALID_TASK_TRANSITION';

  constructor(
    public readonly from: TaskStatus,
    public readonly to: TaskStatus,
  ) {
    super(`Invalid task transition: ${from} → ${to}`);
    this.name = 'TaskTransitionError';
  }
}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) throw new TaskTransitionError(from, to);
}

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL_TASK_STATUSES.includes(status);
}
