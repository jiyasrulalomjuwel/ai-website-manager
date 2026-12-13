'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import {
  isActiveTaskStatus,
  useCancelTask,
  useRetryTask,
  useTaskArtifacts,
  useTaskRun,
  useTaskRunEvents,
} from '@/lib/tasks';
import { useWebsite } from '@/lib/websites';
import { describeError } from '@/lib/errors';
import { buttonClass, cardClass, secondaryButtonClass } from '@/components/ui';
import {
  errorText,
  formatBytes,
  formatDateTime,
  formatDuration,
  InlineError,
  InlineNotice,
  JsonBlock,
  LevelChip,
  StatusChip,
} from '@/components/task-ui';

export default function TaskRunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = params.runId;
  const router = useRouter();
  const { can } = useAuth();

  const queryClient = useQueryClient();
  const run = useTaskRun(runId);
  const active = run.data ? isActiveTaskStatus(run.data.executionStatus) : false;
  const events = useTaskRunEvents(runId, active);
  const artifacts = useTaskArtifacts(runId, active);
  const website = useWebsite(run.data?.websiteId ?? '');
  const cancelTask = useCancelTask();
  const retryTask = useRetryTask();

  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // When the run finishes, pull the final events/artifacts that were produced
  // between the last poll and the terminal transition.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) {
      void queryClient.invalidateQueries({ queryKey: ['tasks', runId] });
    }
    wasActive.current = active;
  }, [active, runId, queryClient]);

  async function onCancel() {
    setActionError(null);
    setNotice(null);
    try {
      await cancelTask.mutateAsync(runId);
      setNotice('Cancellation requested.');
    } catch (caught) {
      setActionError(describeError(caught));
    }
  }

  async function onRetry() {
    setActionError(null);
    setNotice(null);
    try {
      const retried = await retryTask.mutateAsync(runId);
      setNotice('Retry queued.');
      if (retried.id && retried.id !== runId) router.push(`/tasks/${retried.id}`);
    } catch (caught) {
      setActionError(describeError(caught));
    }
  }

  if (run.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-6 w-48 animate-pulse rounded bg-[var(--border)]" />
        <div className="h-24 animate-pulse rounded-lg bg-[var(--surface)]" />
        <div className="h-40 animate-pulse rounded-lg bg-[var(--surface)]" />
      </div>
    );
  }

  if (run.isError || !run.data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-300">Task run not found or you do not have access.</p>
        <Link href="/tasks" className="text-sm text-[var(--accent)]">
          Back to tasks
        </Link>
      </div>
    );
  }

  const data = run.data;
  const runError = errorText(data.error);
  const sortedEvents = [...(events.data ?? [])].sort((left, right) => left.seq - right.seq);
  const meta: Array<{ label: string; value: string }> = [
    { label: 'Run ID', value: data.id },
    { label: 'Trigger', value: data.triggerType },
    { label: 'Attempt', value: String(data.attempt) },
    { label: 'Duration', value: formatDuration(data.durationMs) },
    { label: 'Scheduled for', value: formatDateTime(data.scheduledFor) },
    { label: 'Started', value: formatDateTime(data.startedAt) },
    { label: 'Completed', value: formatDateTime(data.completedAt) },
    { label: 'Created', value: formatDateTime(data.createdAt) },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/tasks" className="text-xs text-[var(--muted)] hover:text-[var(--accent)]">
            ← Tasks
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            {data.taskType.replaceAll('_', ' ')}
            <StatusChip status={data.executionStatus} />
          </h1>
          <p className="text-sm text-[var(--muted)]">
            <Link href={`/websites/${data.websiteId}`} className="hover:text-[var(--accent)]">
              {website.data?.name ?? data.websiteId.slice(0, 8)}
            </Link>
            {' · '}
            {data.triggerType} · attempt {data.attempt}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('task.cancel') && active && (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => void onCancel()}
              disabled={cancelTask.isPending}
            >
              {cancelTask.isPending ? 'Cancelling…' : 'Cancel run'}
            </button>
          )}
          {can('task.retry') && !active && (
            <button
              type="button"
              className={buttonClass}
              onClick={() => void onRetry()}
              disabled={retryTask.isPending}
            >
              {retryTask.isPending ? 'Retrying…' : 'Retry'}
            </button>
          )}
        </div>
      </div>

      {actionError && <InlineError>{actionError}</InlineError>}
      {notice && <InlineNotice>{notice}</InlineNotice>}

      <div className={cardClass}>
        <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
          {meta.map((item) => (
            <div key={item.label}>
              <div className="text-xs uppercase tracking-widest text-[var(--muted)]">
                {item.label}
              </div>
              <div className="break-all">{item.value}</div>
            </div>
          ))}
        </div>
        {data.parentRunId && (
          <div className="mt-3 text-xs text-[var(--muted)]">
            Parent run:{' '}
            <Link href={`/tasks/${data.parentRunId}`} className="text-[var(--accent)]">
              {data.parentRunId.slice(0, 8)}
            </Link>
          </div>
        )}
      </div>

      {runError && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          <div className="mb-1 font-medium">Run error</div>
          <pre className="whitespace-pre-wrap break-words font-sans">{runError}</pre>
        </div>
      )}

      <div className={cardClass}>
        <div className="mb-2 text-sm font-medium">Result summary</div>
        {data.resultSummary === null || data.resultSummary === undefined ? (
          <div className="text-xs text-[var(--muted)]">
            {active ? 'The run is still in progress.' : 'No result summary was recorded.'}
          </div>
        ) : (
          <JsonBlock value={data.resultSummary} />
        )}
      </div>

      <div className={cardClass}>
        <div className="mb-2 text-sm font-medium">Artifacts</div>
        {artifacts.isLoading && (
          <div className="text-xs text-[var(--muted)]">Loading artifacts…</div>
        )}
        {artifacts.isError && <InlineError>Failed to load artifacts.</InlineError>}
        {!artifacts.isLoading && !artifacts.isError && artifacts.data?.length === 0 && (
          <div className="text-xs text-[var(--muted)]">No artifacts were produced.</div>
        )}
        <ul className="space-y-2">
          {artifacts.data?.map((artifact) => (
            <li
              key={artifact.id}
              className="rounded-md border border-[var(--border)] px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all font-mono">{artifact.name ?? artifact.path}</span>
                <span className="text-[var(--muted)]">
                  {artifact.kind} · {artifact.mime} · {formatBytes(artifact.sizeBytes)}
                </span>
              </div>
              {artifact.name && artifact.name !== artifact.path && (
                <div className="break-all font-mono text-[var(--muted)]">{artifact.path}</div>
              )}
              <div className="text-[var(--muted)]">{formatDateTime(artifact.createdAt)}</div>
            </li>
          ))}
        </ul>
      </div>

      <div className={cardClass}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">Event timeline</div>
          {active ? (
            <span className="text-xs text-sky-300">Live · polling every 2s</span>
          ) : (
            <span className="text-xs text-[var(--muted)]">Run finished</span>
          )}
        </div>
        {events.isLoading && <div className="text-xs text-[var(--muted)]">Loading events…</div>}
        {events.isError && <InlineError>Failed to load events.</InlineError>}
        {!events.isLoading && !events.isError && sortedEvents.length === 0 && (
          <div className="text-xs text-[var(--muted)]">No events recorded yet.</div>
        )}
        <ol className="space-y-3">
          {sortedEvents.map((event) => (
            <li key={event.id} className="border-l-2 border-[var(--border)] pl-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-[var(--muted)]">#{event.seq}</span>
                <LevelChip level={event.level} />
                <span className="font-medium">{event.eventType}</span>
                <span className="text-[var(--muted)]">{formatDateTime(event.createdAt)}</span>
              </div>
              <div className="mt-1 text-sm">{event.message}</div>
              {event.payload !== null && event.payload !== undefined && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-[var(--muted)]">Payload</summary>
                  <div className="mt-1">
                    <JsonBlock value={event.payload} />
                  </div>
                </details>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
