export const UserStatuses = ['ACTIVE', 'DISABLED', 'INVITED'] as const;
export type UserStatus = (typeof UserStatuses)[number];

export const TenantStatuses = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type TenantStatus = (typeof TenantStatuses)[number];

export const WebsiteTypes = [
  'GENERAL',
  'WORDPRESS',
  'BLOG_NEWS',
  'ECOMMERCE',
  'PRODUCT_PRICE_LIBRARY',
  'STATIC',
  'CUSTOM',
] as const;
export type WebsiteType = (typeof WebsiteTypes)[number];

export const WebsiteStatuses = ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'] as const;
export type WebsiteStatus = (typeof WebsiteStatuses)[number];

export const WebsiteRoles = ['OWNER', 'EDITOR', 'VIEWER'] as const;
export type WebsiteRole = (typeof WebsiteRoles)[number];

export const ConnectionProtocols = ['SFTP', 'FTPS'] as const;
export type ConnectionProtocol = (typeof ConnectionProtocols)[number];

export const ConnectionStatuses = ['UNTESTED', 'OK', 'FAILED', 'DISABLED'] as const;
export type ConnectionStatus = (typeof ConnectionStatuses)[number];

export const WorkspaceStatuses = ['PENDING', 'READY', 'LOCKED', 'ERROR', 'ARCHIVED'] as const;
export type WorkspaceStatus = (typeof WorkspaceStatuses)[number];

export const SyncDirections = ['REMOTE_TO_LOCAL', 'LOCAL_TO_REMOTE'] as const;
export type SyncDirection = (typeof SyncDirections)[number];

export const SyncStatuses = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type SyncStatus = (typeof SyncStatuses)[number];

export const FileSyncStatuses = [
  'NEW',
  'MODIFIED',
  'DELETED',
  'UNCHANGED',
  'CONFLICT',
  'SKIPPED',
  'DOWNLOADED',
  'ERROR',
] as const;
export type FileSyncStatus = (typeof FileSyncStatuses)[number];

export const TaskStatuses = [
  'PENDING',
  'QUEUED',
  'RUNNING',
  'WAITING_APPROVAL',
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'REJECTED',
] as const;
export type TaskStatus = (typeof TaskStatuses)[number];

export const TaskCategories = [
  'SYNC',
  'SEO_AUDIT',
  'UI_AUDIT',
  'ANALYTICS',
  'RESEARCH',
  'PRICE_MONITORING',
  'CODE_CHANGE',
  'QA_REVIEW',
  'DEPLOYMENT',
  'CUSTOM',
] as const;
export type TaskCategory = (typeof TaskCategories)[number];

export const TaskTriggerTypes = ['MANUAL', 'SCHEDULE', 'EVENT', 'RETRY'] as const;
export type TaskTriggerType = (typeof TaskTriggerTypes)[number];

export const ScheduleTypes = [
  'ONE_TIME',
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'CRON',
  'MANUAL',
  'EVENT',
] as const;
export type ScheduleType = (typeof ScheduleTypes)[number];

export const TaskEventLevels = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type TaskEventLevel = (typeof TaskEventLevels)[number];

export const FindingSeverities = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type FindingSeverity = (typeof FindingSeverities)[number];

export const FindingDetectionMethods = ['DETERMINISTIC', 'AI_ASSISTED'] as const;
export type FindingDetectionMethod = (typeof FindingDetectionMethods)[number];

export const FindingStatuses = [
  'OPEN',
  'ACKNOWLEDGED',
  'RESOLVED',
  'IGNORED',
  'FALSE_POSITIVE',
] as const;
export type FindingStatus = (typeof FindingStatuses)[number];

export const TaskTerminalStatuses: readonly TaskStatus[] = [
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'REJECTED',
];

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return TaskTerminalStatuses.includes(status);
}
