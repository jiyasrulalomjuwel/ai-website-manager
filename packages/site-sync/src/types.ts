import type { PrismaClient } from '@aiwm/database';
import type { ConnectorFactory, RemoteConnectionConfig } from '@aiwm/remote-connectors';

export interface SyncLimits {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  downloadConcurrency: number;
}

export const DEFAULT_SYNC_LIMITS: SyncLimits = {
  maxFiles: 50_000,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxFileBytes: 50 * 1024 * 1024,
  downloadConcurrency: 4,
};

export interface SyncEngineDeps {
  prisma: PrismaClient;
  workspaceRoot: string;
  connectorFactory: ConnectorFactory;
  connectorConfig: RemoteConnectionConfig;
  userExcludes?: string[];
  limits?: Partial<SyncLimits>;
  /** Hard cap for the whole workspace (`WORKSPACE_MAX_BYTES`), checked before downloading. */
  maxWorkspaceBytes?: number;
}

export interface SyncRunStats {
  scanned: number;
  downloaded: number;
  unchanged: number;
  skipped: number;
  conflicts: number;
  deleted: number
  errors: number;
  bytes: number;
  durationMs: number;
  commitHash?: string | null;
}

export class SyncLimitError extends Error {
  readonly code = 'SYNC_LIMIT_EXCEEDED';
}

export class SyncConflictError extends Error {
  readonly code = 'SYNC_CONFLICT';
}

export class SyncCancelledError extends Error {
  readonly code = 'SYNC_CANCELLED';

  constructor(message = 'Sync run was cancelled') {
    super(message);
    this.name = 'SyncCancelledError';
  }
}
