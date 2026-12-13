'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import {
  useAutomations,
  usePauseAutomation,
  useResumeAutomation,
  useRunAutomationNow,
} from '@/lib/automations';
import { useTaskTemplates } from '@/lib/tasks';
import { describeError } from '@/lib/errors';
import { cardClass } from '@/components/ui';
import { InlineError } from '@/components/task-ui';
import { AutomationForm } from '@/components/automation-form';
import { AutomationTable } from '@/components/automation-table';
import { Pagination } from '@/components/pagination';

const PAGE_SIZE = 10;

export function AutomationsPanel({ websiteId }: { websiteId: string }) {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const automations = useAutomations({ websiteId, page, pageSize: PAGE_SIZE });
  const templates = useTaskTemplates();
  const pauseAutomation = usePauseAutomation();
  const resumeAutomation = useResumeAutomation();
  const runAutomationNow = useRunAutomationNow();

  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canManage = can('automation.manage');
  const canRun = can('automation.run');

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
    <div className="space-y-4">
      {error && <InlineError>{error}</InlineError>}

      <AutomationTable
        schedules={automations.data?.items}
        loading={automations.isLoading}
        failed={automations.isError}
        showWebsite={false}
        emptyMessage="No automations for this website yet."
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
          total={automations.data.total}
          onPageChange={setPage}
          disabled={automations.isFetching}
          itemLabel="schedule"
        />
      )}

      {canManage && (
        <div className={cardClass}>
          <div className="mb-3 text-sm font-medium">Quick create automation</div>
          <AutomationForm
            fixedWebsiteId={websiteId}
            templates={templates.data ?? []}
            templatesLoading={templates.isLoading}
            compact
          />
        </div>
      )}
    </div>
  );
}
