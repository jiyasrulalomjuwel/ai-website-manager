'use client';

import Link from 'next/link';
import type { TaskRun } from '@/lib/tasks';
import {
  EmptyRow,
  formatDateTime,
  formatDuration,
  SkeletonRows,
  StatusChip,
} from '@/components/task-ui';

interface TaskRunTableProps {
  runs: TaskRun[] | undefined;
  loading?: boolean;
  failed?: boolean;
  showWebsite?: boolean;
  websiteNames?: Record<string, string>;
  emptyMessage?: string;
}

function websiteLabel(websiteId: string, websiteNames?: Record<string, string>): string {
  return websiteNames?.[websiteId] ?? websiteId.slice(0, 8);
}

export function TaskRunTable({
  runs,
  loading = false,
  failed = false,
  showWebsite = false,
  websiteNames,
  emptyMessage = 'No task runs yet.',
}: TaskRunTableProps) {
  const columns = showWebsite ? 9 : 8;

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)]">
      <table className="w-full text-left text-sm">
        <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
          <tr>
            <th className="px-4 py-3">Run</th>
            {showWebsite && <th className="px-4 py-3">Website</th>}
            <th className="px-4 py-3">Type</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Trigger</th>
            <th className="px-4 py-3">Attempt</th>
            <th className="px-4 py-3">Started</th>
            <th className="px-4 py-3">Duration</th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {loading && <SkeletonRows columns={columns} />}
          {!loading && failed && (
            <EmptyRow colSpan={columns}>
              <span className="text-red-300">Failed to load task runs.</span>
            </EmptyRow>
          )}
          {!loading && !failed && runs?.length === 0 && (
            <EmptyRow colSpan={columns}>{emptyMessage}</EmptyRow>
          )}
          {!loading &&
            !failed &&
            runs?.map((run) => (
              <tr key={run.id} className="border-t border-[var(--border)]">
                <td className="px-4 py-2 font-mono text-xs">{run.id.slice(0, 8)}</td>
                {showWebsite && (
                  <td className="px-4 py-2">
                    <Link
                      href={`/websites/${run.websiteId}`}
                      className="hover:text-[var(--accent)]"
                    >
                      {websiteLabel(run.websiteId, websiteNames)}
                    </Link>
                  </td>
                )}
                <td className="px-4 py-2">{run.taskType.replaceAll('_', ' ')}</td>
                <td className="px-4 py-2">
                  <StatusChip status={run.executionStatus} />
                </td>
                <td className="px-4 py-2 text-[var(--muted)]">{run.triggerType}</td>
                <td className="px-4 py-2 text-[var(--muted)]">{run.attempt}</td>
                <td className="px-4 py-2 text-[var(--muted)]">{formatDateTime(run.startedAt)}</td>
                <td className="px-4 py-2 text-[var(--muted)]">{formatDuration(run.durationMs)}</td>
                <td className="px-4 py-2 text-right">
                  <Link href={`/tasks/${run.id}`} className="text-xs text-[var(--accent)]">
                    Open
                  </Link>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
