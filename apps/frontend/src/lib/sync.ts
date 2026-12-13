'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './api';

export interface Connection {
  id: string;
  label: string | null;
  protocol: string;
  hostname: string;
  port: number;
  username: string;
  remoteRootPath: string;
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  hostKeyFingerprint: string | null;
  hasSecret: boolean;
  secretKind: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  protocol: string;
  hostname: string;
  permissions?: { rootExists: boolean; canRead: boolean; canWrite: boolean | null; listingSample: number };
  hostKeyFingerprint?: string;
  error?: { code: string; message: string };
}

export interface SyncRun {
  id: string;
  mode: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  stats: Record<string, unknown> | null;
  error: { code?: string; message?: string } | null;
}

export interface SyncSnapshot {
  id: string;
  snapshotHash: string;
  syncStatus: string;
  totalFiles: number;
  changedFiles: number;
  deletedFiles: number;
  createdAt: string;
  completedAt: string | null;
}

export interface SyncFileRecord {
  id: string;
  relativePath: string;
  syncStatus: string;
  resolution: string | null;
  error: string | null;
  localChecksum: string | null;
  remoteChecksum: string | null;
}

export interface WorkspaceInfo {
  id: string;
  workspaceId: string;
  /** Server-relative path for display, e.g. `workspaces/<websiteId>`. */
  displayPath?: string;
  /** Legacy absolute server path returned by older backends; prefer displayPath. */
  localPath?: string;
  status: string;
  diskUsageBytes: string;
  lastUsedAt: string | null;
  repository: {
    id: string;
    path: string;
    branch: string;
    lastCommitHash: string | null;
  } | null;
  gitStatus: { branch: string; clean: boolean; files: number } | null;
}

export interface GitLogEntry {
  hash: string;
  date: string;
  message: string;
  authorName: string;
}

export function useConnections(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'connections'],
    queryFn: () => apiFetch<Connection[]>(`/websites/${websiteId}/connections`),
  });
}

export function useCreateConnection(websiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<Connection>(`/websites/${websiteId}/connections`, { method: 'POST', body: input }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['websites', websiteId, 'connections'] }),
  });
}

export function useTestConnection(websiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ connectionId, write }: { connectionId: string; write: boolean }) =>
      apiFetch<ConnectionTestResult>(
        `/websites/${websiteId}/connections/${connectionId}/test`,
        { method: 'POST', body: { write } },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['websites', websiteId, 'connections'] }),
  });
}

export function useDeleteConnection(websiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiFetch<{ ok: true }>(`/websites/${websiteId}/connections/${connectionId}`, {
        method: 'DELETE',
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['websites', websiteId, 'connections'] }),
  });
}

export function useSyncRuns(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'sync', 'runs'],
    queryFn: () => apiFetch<SyncRun[]>(`/websites/${websiteId}/sync/runs`),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.some((run) => run.status === 'PENDING' || run.status === 'RUNNING') ? 3000 : false;
    },
  });
}

export function useSnapshots(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'sync', 'snapshots'],
    queryFn: () => apiFetch<SyncSnapshot[]>(`/websites/${websiteId}/sync/snapshots`),
    refetchInterval: 5000,
  });
}

export function useConflicts(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'sync', 'conflicts'],
    queryFn: () => apiFetch<SyncFileRecord[]>(`/websites/${websiteId}/sync/conflicts`),
    refetchInterval: 5000,
  });
}

export function useStartSync(websiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mode: 'INITIAL' | 'INCREMENTAL') =>
      apiFetch<SyncRun>(`/websites/${websiteId}/sync`, { method: 'POST', body: { mode } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['websites', websiteId, 'sync'] });
    },
  });
}

export function useResolveConflict(websiteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fileId, resolution }: { fileId: string; resolution: 'KEEP_LOCAL' | 'KEEP_REMOTE' }) =>
      apiFetch<SyncFileRecord>(`/websites/${websiteId}/sync/conflicts/${fileId}/resolve`, {
        method: 'POST',
        body: { resolution },
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['websites', websiteId, 'sync', 'conflicts'] }),
  });
}

export function useWorkspace(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'workspace'],
    queryFn: () => apiFetch<WorkspaceInfo>(`/websites/${websiteId}/workspace`),
    retry: false,
  });
}

export function useGitLog(websiteId: string) {
  return useQuery({
    queryKey: ['websites', websiteId, 'workspace', 'git-log'],
    queryFn: () => apiFetch<GitLogEntry[]>(`/websites/${websiteId}/workspace/git/log?limit=20`),
    retry: false,
  });
}
