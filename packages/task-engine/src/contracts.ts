import { QUEUE_NAMES } from '@aiwm/shared';

export interface TaskJobData {
  taskRunId: string;
}

export interface SyncTaskJobData {
  syncRunId: string;
  taskRunId?: string;
}

export function taskJobId(taskRunId: string): string {
  return `task-${taskRunId}`;
}

export function syncJobId(syncRunId: string): string {
  return `sync-${syncRunId}`;
}

export const TASK_QUEUE = QUEUE_NAMES.TASK;
export const SYNC_QUEUE = QUEUE_NAMES.SYNC;

export function cancelChannel(taskRunId: string): string {
  return `cancel:${taskRunId}`;
}

export const DEFAULT_EXECUTION_POLICY = {
  timeoutMs: 15 * 60_000,
  maxAttempts: 3,
  requireApprovalForWrites: true,
  maxModelCalls: 40,
  aiEnabled: true,
} as const;
