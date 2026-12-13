'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './api';

export interface WebsiteSettings {
  id: string;
  timezone: string;
  preferredLanguage: string;
  defaultModelProfileId: string | null;
  automationPolicy: Record<string, unknown>;
  deploymentPolicy: Record<string, unknown>;
}

export interface Website {
  id: string;
  name: string;
  domain: string;
  websiteType: string;
  framework: string | null;
  status: string;
  defaultBranch: string;
  createdAt: string;
  settings: WebsiteSettings | null;
  _count?: { members: number };
}

export interface WebsiteMember {
  id: string;
  role: string;
  user: { id: string; name: string; email: string; status: string };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface WebsiteOverview {
  website: Website;
  capabilities: {
    supportsSourceSync: boolean;
    supportsWordPressApi: boolean;
    supportsProductLibrary: boolean;
    supportsUiAudit: boolean;
  };
  stats: {
    tasks: { total: number; active: number; failed: number };
    findings: { open: number; bySeverity: Record<string, number> };
    pendingApprovals: number;
    upcomingSchedules: unknown[];
    usage: { monthCostUsd: number };
  };
}

export interface WebsiteListFilters {
  search?: string;
  page?: number;
  pageSize?: number;
}

function websiteQueryString(filters: WebsiteListFilters): string {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function useWebsites(filters: WebsiteListFilters = {}) {
  return useQuery({
    queryKey: ['websites', 'list', filters],
    queryFn: () => apiFetch<Paginated<Website>>(`/websites${websiteQueryString(filters)}`),
    placeholderData: keepPreviousData,
  });
}

/**
 * Every website for dropdown lookups. The list endpoint has no by-id filter,
 * so walk the pages until `total` is covered (max page size is 100).
 */
async function fetchAllWebsites(): Promise<Website[]> {
  const pageSize = 100;
  const first = await apiFetch<Paginated<Website>>(`/websites?page=1&pageSize=${pageSize}`);
  const items = [...first.items];
  const pages = Math.ceil(first.total / pageSize);
  for (let page = 2; page <= pages; page += 1) {
    const next = await apiFetch<Paginated<Website>>(
      `/websites?page=${page}&pageSize=${pageSize}`,
    );
    items.push(...next.items);
  }
  return items;
}

export function useAllWebsites() {
  return useQuery({ queryKey: ['websites', 'all'], queryFn: fetchAllWebsites });
}

export function useWebsite(id: string) {
  return useQuery({
    queryKey: ['websites', id],
    queryFn: () => apiFetch<Website>(`/websites/${id}`),
    enabled: Boolean(id),
  });
}

export function useWebsiteOverview(id: string) {
  return useQuery({
    queryKey: ['websites', id, 'overview'],
    queryFn: () => apiFetch<WebsiteOverview>(`/websites/${id}/overview`),
    enabled: Boolean(id),
  });
}

export function useWebsiteMembers(id: string) {
  return useQuery({
    queryKey: ['websites', id, 'members'],
    queryFn: () => apiFetch<WebsiteMember[]>(`/websites/${id}/members`),
    enabled: Boolean(id),
  });
}

export function useCreateWebsite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      domain: string;
      websiteType: string;
      framework?: string;
    }) => apiFetch<Website>('/websites', { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['websites'] }),
  });
}

export function useUpdateWebsite(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<Website>(`/websites/${id}`, { method: 'PATCH', body: input }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['websites'] });
      void queryClient.invalidateQueries({ queryKey: ['websites', id] });
    },
  });
}

export function useUpdateWebsiteSettings(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<WebsiteSettings>(`/websites/${id}/settings`, { method: 'PATCH', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['websites', id] }),
  });
}

export function useAddWebsiteMember(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; role: string }) =>
      apiFetch<WebsiteMember>(`/websites/${id}/members`, { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['websites', id, 'members'] }),
  });
}

export function useArchiveWebsite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: true }>(`/websites/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['websites'] }),
  });
}
