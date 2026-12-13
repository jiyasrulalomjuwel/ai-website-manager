'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isTerminalTaskStatus,
  type TaskCategory,
  type TaskStatus,
  type TaskTriggerType,
} from '@aiwm/shared';
import { apiFetch } from './api';
import { toList, toPage, type ListResponse } from './pagination';

export interface TaskTemplate {
  id: string;
  name: string;
  slug: string;
  taskCategory: TaskCategory;
  description: string;
  requiredCapabilities: string[];
  enabled?: boolean;
}

export interface TaskRun {
  id: string;
  websiteId: string;
  taskType: TaskCategory;
  triggerType: TaskTriggerType;
  executionStatus: TaskStatus;
  scheduledFor: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  inputSnapshot: unknown;
  normalizedSpec: unknown;
  resultSummary: unknown;
  error: unknown;
  attempt: number;
  parentRunId: string | null;
  createdAt: string;
}

export interface TaskRunEvent {
  id: string;
  seq: number;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | string;
  eventType: string;
  message: string;
  payload: unknown;
  createdAt: string;
}

export interface TaskArtifact {
  id: string;
  name?: string;
  kind: string;
  path: string;
  mime: string;
  sizeBytes: string | number;
  createdAt: string;
}

export interface TaskListFilters {
  websiteId?: string;
  status?: string;
  taskType?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateTaskInput {
  websiteId: string;
  instruction: string;
  taskTemplateId?: string;
  modelProfileId?: string;
  agentProfileId?: string;
}

function queryString(filters: TaskListFilters): string {
  const params = new URLSearchParams();
  if (filters.websiteId) params.set('websiteId', filters.websiteId);
  if (filters.status) params.set('status', filters.status);
  if (filters.taskType) params.set('taskType', filters.taskType);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function isActiveTaskStatus(status: TaskStatus): boolean {
  return !isTerminalTaskStatus(status);
}

function hasActiveRuns(runs: TaskRun[] | undefined): boolean {
  return Boolean(runs?.some((run) => isActiveTaskStatus(run.executionStatus)));
}

export function useTaskTemplates() {
  return useQuery({
    queryKey: ['task-templates'],
    queryFn: async () => toList(await apiFetch<ListResponse<TaskTemplate>>('/task-templates')),
    staleTime: 60_000,
  });
}

export function useTasks(filters: TaskListFilters = {}) {
  return useQuery({
    queryKey: ['tasks', 'list', filters],
    queryFn: async () =>
      toPage(
        await apiFetch<ListResponse<TaskRun>>(`/tasks${queryString(filters)}`),
        filters.page ?? 1,
        filters.pageSize ?? 20,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      hasActiveRuns(query.state.data?.items) ? 5000 : false,
  });
}

export function useWebsiteTasks(
  websiteId: string,
  filters: Omit<TaskListFilters, 'websiteId'> = {},
) {
  return useQuery({
    queryKey: ['tasks', 'website', websiteId, filters],
    queryFn: async () =>
      toPage(
        await apiFetch<ListResponse<TaskRun>>(
          `/websites/${websiteId}/tasks${queryString(filters)}`,
        ),
        filters.page ?? 1,
        filters.pageSize ?? 20,
      ),
    enabled: Boolean(websiteId),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      hasActiveRuns(query.state.data?.items) ? 5000 : false,
  });
}

export function useTaskRun(runId: string) {
  return useQuery({
    queryKey: ['tasks', runId],
    queryFn: () => apiFetch<TaskRun>(`/tasks/${runId}`),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const run = query.state.data;
      return run && isActiveTaskStatus(run.executionStatus) ? 2000 : false;
    },
  });
}

/**
 * Polls every 2s while the run is active; pass `active` from the run detail query.
 * Only new events are requested (`afterSeq`) and merged into the cached list.
 */
export function useTaskRunEvents(runId: string, active: boolean) {
  return useQuery({
    queryKey: ['tasks', runId, 'events'],
    queryFn: async ({ client }) => {
      const key = ['tasks', runId, 'events'] as const;
      const existing = client.getQueryData<TaskRunEvent[]>(key) ?? [];
      const afterSeq = existing.reduce((max, event) => Math.max(max, event.seq), 0);
      const incoming = toList(
        await apiFetch<ListResponse<TaskRunEvent>>(`/tasks/${runId}/events?afterSeq=${afterSeq}`),
      );
      if (incoming.length === 0) return existing;
      const byId = new Map(existing.map((event) => [event.id, event]));
      for (const event of incoming) byId.set(event.id, event);
      return [...byId.values()].sort((left, right) => left.seq - right.seq);
    },
    enabled: Boolean(runId),
    refetchInterval: active ? 2000 : false,
  });
}

export function useTaskArtifacts(runId: string, active = false) {
  return useQuery({
    queryKey: ['tasks', runId, 'artifacts'],
    queryFn: async () =>
      toList(await apiFetch<ListResponse<TaskArtifact>>(`/tasks/${runId}/artifacts`)),
    enabled: Boolean(runId),
    refetchInterval: active ? 2000 : false,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTaskInput) =>
      apiFetch<TaskRun>('/tasks', { method: 'POST', body: input }),
    onSuccess: (run) => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['websites', run.websiteId, 'overview'] });
    },
  });
}

export function useCancelTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => apiFetch<TaskRun>(`/tasks/${runId}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useRetryTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => apiFetch<TaskRun>(`/tasks/${runId}/retry`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
