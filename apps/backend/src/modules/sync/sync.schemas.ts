import { z } from 'zod';

export const startSyncSchema = z.object({
  mode: z.enum(['INITIAL', 'INCREMENTAL']).default('INCREMENTAL'),
});

export const resolveConflictSchema = z.object({
  resolution: z.enum(['KEEP_LOCAL', 'KEEP_REMOTE']),
});

export const syncPaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export type StartSyncInput = z.infer<typeof startSyncSchema>;
export type ResolveConflictInput = z.infer<typeof resolveConflictSchema>;
export type SyncPagination = z.infer<typeof syncPaginationSchema>;
