'use client';

import { Suspense } from 'react';
import { TaskStatuses } from '@aiwm/shared';
import { useTasks } from '@/lib/tasks';
import { useAllWebsites } from '@/lib/websites';
import { positiveInt, useQueryParams } from '@/lib/search-params';
import { inputClass, secondaryButtonClass } from '@/components/ui';
import { TaskRunTable } from '@/components/task-run-table';
import { Pagination } from '@/components/pagination';

const PAGE_SIZE = 20;

function TasksPageContent() {
  const { searchParams, setParams } = useQueryParams();
  const websiteId = searchParams.get('websiteId') ?? '';
  const status = searchParams.get('status') ?? '';
  const page = positiveInt(searchParams.get('page'));

  const websites = useAllWebsites();
  const tasks = useTasks({
    websiteId: websiteId || undefined,
    status: status || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const websiteList = websites.data ?? [];
  const websiteNames = Object.fromEntries(websiteList.map((website) => [website.id, website.name]));
  const total = tasks.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Tasks</h1>
        <p className="text-sm text-[var(--muted)]">Task runs across your websites, newest first.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter tasks by website"
          className={`${inputClass} max-w-xs`}
          value={websiteId}
          onChange={(event) => setParams({ websiteId: event.target.value || null, page: null })}
        >
          <option value="">All websites</option>
          {websiteList.map((website) => (
            <option key={website.id} value={website.id}>
              {website.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter tasks by status"
          className={`${inputClass} max-w-xs`}
          value={status}
          onChange={(event) => setParams({ status: event.target.value || null, page: null })}
        >
          <option value="">All statuses</option>
          {TaskStatuses.map((item) => (
            <option key={item} value={item}>
              {item.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
        {(websiteId || status) && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => setParams({ websiteId: null, status: null, page: null })}
          >
            Clear filters
          </button>
        )}
      </div>

      <TaskRunTable
        runs={tasks.data?.items}
        loading={tasks.isLoading}
        failed={tasks.isError}
        showWebsite
        websiteNames={websiteNames}
        emptyMessage="No task runs match these filters."
      />

      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        onPageChange={(next) => setParams({ page: next === 1 ? null : next })}
        disabled={tasks.isFetching}
        itemLabel="run"
      />
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="text-sm text-[var(--muted)]">Loading…</div>}>
      <TasksPageContent />
    </Suspense>
  );
}
