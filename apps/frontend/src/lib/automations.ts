'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ScheduleType, TaskCategory } from '@aiwm/shared';
import { apiFetch } from './api';
import { toPage, type ListResponse } from './pagination';

export interface AutomationSchedule {
  id: string;
  websiteId: string;
  taskTemplateId: string | null;
  name: string;
  scheduleType: ScheduleType;
  cronExpression: string | null;
  runAt: string | null;
  timezone: string;
  customPrompt: string | null;
  enabled: boolean;
  pausedReason: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  website?: { id: string; name: string } | null;
  taskTemplate?: { id: string; name: string; taskCategory: TaskCategory } | null;
}

export interface CreateAutomationInput {
  websiteId: string;
  name: string;
  scheduleType: ScheduleType;
  taskTemplateId?: string;
  cronExpression?: string;
  runAt?: string;
  timezone?: string;
  customPrompt?: string;
  enabled?: boolean;
}

export type UpdateAutomationInput = Partial<Omit<CreateAutomationInput, 'websiteId'>>;

export interface CronParts {
  time: string;
  weekday?: number;
  monthDay?: number;
}

/**
 * Builds a 5-field cron expression for the friendly schedule types.
 * Returns null for non-cron schedule types or an invalid time.
 */
export function buildCronExpression(scheduleType: ScheduleType, parts: CronParts): string | null {
  if (scheduleType !== 'DAILY' && scheduleType !== 'WEEKLY' && scheduleType !== 'MONTHLY') {
    return null;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(parts.time);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  if (scheduleType === 'DAILY') return `${minute} ${hour} * * *`;
  if (scheduleType === 'WEEKLY') return `${minute} ${hour} * * ${parts.weekday ?? 1}`;
  const monthDay = Math.min(31, Math.max(1, parts.monthDay ?? 1));
  return `${minute} ${hour} ${monthDay} * *`;
}

export interface AutomationListFilters {
  websiteId?: string;
  page?: number;
  pageSize?: number;
}

function automationQueryString(filters: AutomationListFilters): string {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function useAutomations(filters: AutomationListFilters = {}) {
  const { websiteId } = filters;
  const base = websiteId ? `/websites/${websiteId}/automations` : '/automations';
  return useQuery({
    queryKey: ['automations', 'list', filters],
    queryFn: async () =>
      toPage(
        await apiFetch<ListResponse<AutomationSchedule>>(
          `${base}${automationQueryString(filters)}`,
        ),
        filters.page ?? 1,
        filters.pageSize ?? 25,
      ),
    placeholderData: keepPreviousData,
  });
}

export function useCreateAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAutomationInput) =>
      apiFetch<AutomationSchedule>('/automations', { method: 'POST', body: input }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}

export function useUpdateAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAutomationInput }) =>
      apiFetch<AutomationSchedule>(`/automations/${id}`, { method: 'PATCH', body: input }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}

export function useDeleteAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: true }>(`/automations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}

export function usePauseAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<AutomationSchedule>(`/automations/${id}/pause`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}

export function useResumeAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<AutomationSchedule>(`/automations/${id}/resume`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}

export function useRunAutomationNow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<unknown>(`/automations/${id}/run-now`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
