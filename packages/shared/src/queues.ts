export const QUEUE_NAMES = {
  SCHEDULER: 'scheduler.dispatch',
  TASK: 'task.run',
  SYNC: 'sync.run',
  AUDIT: 'audit.run',
  GOOGLE: 'google.fetch',
  RESEARCH: 'research.run',
  AGENT: 'agent.run',
  DEPLOYMENT: 'deployment.run',
  NOTIFICATION: 'notification.send',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface SyncJobData {
  syncRunId: string;
  taskRunId?: string;
}
