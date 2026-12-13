'use client';

import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { useGitLog, useWorkspace } from '@/lib/sync';
import { cardClass, secondaryButtonClass } from '@/components/ui';
import { InlineError } from '@/components/task-ui';

export function SourceCodePanel({ websiteId }: { websiteId: string }) {
  const workspace = useWorkspace(websiteId);
  const log = useGitLog(websiteId);

  if (workspace.isLoading) {
    return <div className="text-sm text-[var(--muted)]">Loading workspace…</div>;
  }

  if (workspace.isError || !workspace.data) {
    const notFound = workspace.error instanceof ApiError && workspace.error.status === 404;
    if (notFound || !workspace.error) {
      return (
        <div className={`${cardClass} text-sm text-[var(--muted)]`}>
          No workspace yet. Configure a remote connection and run an initial import in the
          Synchronization tab.
        </div>
      );
    }
    return (
      <div className={`${cardClass} space-y-3`}>
        <InlineError>Failed to load the workspace: {describeError(workspace.error)}</InlineError>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => void workspace.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }

  const data = workspace.data;

  return (
    <div className="space-y-4">
      <div className={cardClass}>
        <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">Status</div>
            <div>{data.status}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">Branch</div>
            <div>{data.repository?.branch ?? data.gitStatus?.branch ?? 'main'}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">Last commit</div>
            <div className="font-mono text-xs">
              {data.repository?.lastCommitHash?.slice(0, 12) ?? 'none'}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">Disk usage</div>
            <div>{(Number(data.diskUsageBytes) / 1024 / 1024).toFixed(2)} MB</div>
          </div>
        </div>
        <div className="mt-3 break-all text-xs text-[var(--muted)]">
          {data.displayPath ?? data.localPath}
        </div>
        {data.gitStatus && !data.gitStatus.clean && (
          <div className="mt-2 text-xs text-amber-300">
            {data.gitStatus.files} uncommitted file(s) in the workspace
          </div>
        )}
      </div>

      {log.isError && (
        <InlineError>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Failed to load commit history: {describeError(log.error)}</span>
            <button type="button" className="underline" onClick={() => void log.refetch()}>
              Retry
            </button>
          </div>
        </InlineError>
      )}

      <div className="overflow-hidden rounded-lg border border-[var(--border)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
            <tr>
              <th className="px-4 py-3">Commit</th>
              <th className="px-4 py-3">Message</th>
              <th className="px-4 py-3">Author</th>
              <th className="px-4 py-3">Date</th>
            </tr>
          </thead>
          <tbody>
            {log.data?.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-[var(--muted)]">
                  No commits yet.
                </td>
              </tr>
            )}
            {log.data?.map((entry) => (
              <tr key={entry.hash} className="border-t border-[var(--border)]">
                <td className="px-4 py-2 font-mono text-xs">{entry.hash.slice(0, 8)}</td>
                <td className="px-4 py-2">{entry.message}</td>
                <td className="px-4 py-2 text-[var(--muted)]">{entry.authorName}</td>
                <td className="px-4 py-2 text-[var(--muted)]">
                  {new Date(entry.date).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
