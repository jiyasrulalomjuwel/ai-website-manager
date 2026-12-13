'use client';

import type { AutomationSchedule } from '@/lib/automations';
import { EmptyRow, formatDateTime, SkeletonRows } from '@/components/task-ui';

const smallButtonClass =
  'rounded-md border border-[var(--border)] px-2 py-1 text-xs hover:border-[var(--accent)] disabled:opacity-60';

interface AutomationTableProps {
  schedules: AutomationSchedule[] | undefined;
  loading?: boolean;
  failed?: boolean;
  websiteNames?: Record<string, string>;
  showWebsite?: boolean;
  emptyMessage?: string;
  canManage?: boolean;
  canRun?: boolean;
  pendingId?: string | null;
  onPause?: (id: string) => void;
  onResume?: (id: string) => void;
  onRunNow?: (id: string) => void;
}

function websiteLabel(websiteId: string, websiteNames?: Record<string, string>): string {
  return websiteNames?.[websiteId] ?? websiteId.slice(0, 8);
}

function scheduleExpression(schedule: AutomationSchedule): string {
  if (schedule.cronExpression) return schedule.cronExpression;
  if (schedule.runAt) return formatDateTime(schedule.runAt);
  return schedule.scheduleType === 'MANUAL' ? 'Manual' : '—';
}

export function AutomationTable({
  schedules,
  loading = false,
  failed = false,
  websiteNames,
  showWebsite = true,
  emptyMessage = 'No automations yet.',
  canManage = false,
  canRun = false,
  pendingId = null,
  onPause,
  onResume,
  onRunNow,
}: AutomationTableProps) {
  const columns = showWebsite ? 9 : 8;
  const hasActions = canManage || canRun;

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)]">
      <table className="w-full text-left text-sm">
        <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
          <tr>
            {showWebsite && <th className="px-4 py-3">Website</th>}
            <th className="px-4 py-3">Name</th>
            <th className="px-4 py-3">Type</th>
            <th className="px-4 py-3">Schedule</th>
            <th className="px-4 py-3">Next run</th>
            <th className="px-4 py-3">Last run</th>
            <th className="px-4 py-3">Enabled</th>
            <th className="px-4 py-3">Timezone</th>
            {hasActions && <th className="px-4 py-3" />}
          </tr>
        </thead>
        <tbody>
          {loading && <SkeletonRows columns={columns} />}
          {!loading && failed && (
            <EmptyRow colSpan={columns}>
              <span className="text-red-300">Failed to load automations.</span>
            </EmptyRow>
          )}
          {!loading && !failed && schedules?.length === 0 && (
            <EmptyRow colSpan={columns}>{emptyMessage}</EmptyRow>
          )}
          {!loading &&
            !failed &&
            schedules?.map((schedule) => {
              const pending = pendingId === schedule.id;
              return (
                <tr key={schedule.id} className="border-t border-[var(--border)]">
                  {showWebsite && (
                    <td className="px-4 py-2">
                      {websiteNames?.[schedule.websiteId] ??
                        schedule.website?.name ??
                        websiteLabel(schedule.websiteId, websiteNames)}
                    </td>
                  )}
                  <td className="px-4 py-2">
                    <div>{schedule.name}</div>
                    {schedule.taskTemplate && (
                      <div className="text-xs text-[var(--muted)]">
                        {schedule.taskTemplate.name}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2 text-[var(--muted)]">{schedule.scheduleType}</td>
                  <td className="px-4 py-2 font-mono text-xs text-[var(--muted)]">
                    {scheduleExpression(schedule)}
                  </td>
                  <td className="px-4 py-2 text-[var(--muted)]">
                    {formatDateTime(schedule.nextRunAt)}
                  </td>
                  <td className="px-4 py-2 text-[var(--muted)]">
                    {formatDateTime(schedule.lastRunAt)}
                  </td>
                  <td className="px-4 py-2">
                    {schedule.enabled ? (
                      <span className="text-emerald-300">Enabled</span>
                    ) : (
                      <span className="text-amber-300" title={schedule.pausedReason ?? undefined}>
                        Paused
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-xs text-[var(--muted)]">{schedule.timezone}</td>
                  {hasActions && (
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1">
                        {canManage && schedule.enabled && onPause && (
                          <button
                            type="button"
                            className={smallButtonClass}
                            disabled={pending}
                            onClick={() => onPause(schedule.id)}
                          >
                            Pause
                          </button>
                        )}
                        {canManage && !schedule.enabled && onResume && (
                          <button
                            type="button"
                            className={smallButtonClass}
                            disabled={pending}
                            onClick={() => onResume(schedule.id)}
                          >
                            Resume
                          </button>
                        )}
                        {canRun && onRunNow && (
                          <button
                            type="button"
                            className={smallButtonClass}
                            disabled={pending}
                            onClick={() => onRunNow(schedule.id)}
                          >
                            Run now
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
