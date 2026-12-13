'use client';

import { Suspense, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useAllWebsites } from '@/lib/websites';
import {
  useAutomations,
  usePauseAutomation,
  useResumeAutomation,
  useRunAutomationNow,
} from '@/lib/automations';
import { useTaskTemplates } from '@/lib/tasks';
import { describeError } from '@/lib/errors';
import { positiveInt, useQueryParams } from '@/lib/search-params';
import { buttonClass, cardClass, inputClass } from '@/components/ui';
import { InlineError } from '@/components/task-ui';
import { AutomationForm } from '@/components/automation-form';
import { AutomationTable } from '@/components/automation-table';
import { Pagination } from '@/components/pagination';

const PAGE_SIZE = 20;

function AutomationsPageContent() {
  const { can } = useAuth();
  const { searchParams, setParams } = useQueryParams();
  const websites = useAllWebsites();
  const templates = useTaskTemplates();
  const pauseAutomation = usePauseAutomation();
  const resumeAutomation = useResumeAutomation();
  const runAutomationNow = useRunAutomationNow();

  const websiteFilter = searchParams.get('websiteId') ?? '';
  const page = positiveInt(searchParams.get('page'));

  const automations = useAutomations({
    websiteId: websiteFilter || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  const [showBuilder, setShowBuilder] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canManage = can('automation.manage');
  const canRun = can('automation.run');
  const websiteList = websites.data ?? [];
  const websiteNames = Object.fromEntries(websiteList.map((website) => [website.id, website.name]));
  const total = automations.data?.total ?? 0;

  function setFilter(websiteId: string) {
    setParams({ websiteId: websiteId || null, page: null });
  }

  async function onAction(action: 'pause' | 'resume' | 'run-now', id: string) {
    setPendingId(id);
    setError(null);
    try {
      if (action === 'pause') await pauseAutomation.mutateAsync(id);
      else if (action === 'resume') await resumeAutomation.mutateAsync(id);
      else await runAutomationNow.mutateAsync(id);
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Automations</h1>
          <p className="text-sm text-[var(--muted)]">Scheduled task runs across your websites.</p>
        </div>
        {canManage && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => setShowBuilder((value) => !value)}
          >
            {showBuilder ? 'Cancel' : 'New automation'}
          </button>
        )}
      </div>

      {showBuilder && canManage && (
        <div className={cardClass}>
          <div className="mb-3 text-sm font-medium">Automation builder</div>
          <AutomationForm
            websites={websiteList}
            templates={templates.data ?? []}
            templatesLoading={templates.isLoading}
            onCreated={() => setShowBuilder(false)}
          />
        </div>
      )}

      {error && <InlineError>{error}</InlineError>}

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter automations by website"
          className={`${inputClass} max-w-xs`}
          value={websiteFilter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="">All websites</option>
          {websiteList.map((website) => (
            <option key={website.id} value={website.id}>
              {website.name}
            </option>
          ))}
        </select>
        {automations.data && (
          <span className="text-xs text-[var(--muted)]">
            {total} schedule{total === 1 ? '' : 's'}
          </span>
        )}
      </div>

      <AutomationTable
        schedules={automations.data?.items}
        loading={automations.isLoading}
        failed={automations.isError}
        websiteNames={websiteNames}
        canManage={canManage}
        canRun={canRun}
        pendingId={pendingId}
        onPause={(id) => void onAction('pause', id)}
        onResume={(id) => void onAction('resume', id)}
        onRunNow={(id) => void onAction('run-now', id)}
      />

      {automations.data && (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(next) => setParams({ page: next === 1 ? null : next })}
          disabled={automations.isFetching}
          itemLabel="schedule"
        />
      )}
    </div>
  );
}

export default function AutomationsPage() {
  return (
    <Suspense fallback={<div className="text-sm text-[var(--muted)]">Loading…</div>}>
      <AutomationsPageContent />
    </Suspense>
  );
}
