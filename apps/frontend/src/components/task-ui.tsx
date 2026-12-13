import type { ReactNode } from 'react';

const STATUS_STYLES: Record<string, string> = {
  SUCCEEDED: 'border-emerald-500/40 text-emerald-300',
  FAILED: 'border-red-500/40 text-red-300',
  TIMED_OUT: 'border-red-500/40 text-red-300',
  REJECTED: 'border-red-500/40 text-red-300',
  CANCELLED: 'border-[var(--border)] text-[var(--muted)]',
  RUNNING: 'border-sky-500/40 text-sky-300',
  QUEUED: 'border-amber-500/40 text-amber-300',
  PENDING: 'border-amber-500/40 text-amber-300',
  WAITING_APPROVAL: 'border-violet-500/40 text-violet-300',
};

const LEVEL_STYLES: Record<string, string> = {
  DEBUG: 'border-[var(--border)] text-[var(--muted)]',
  INFO: 'border-sky-500/40 text-sky-300',
  WARN: 'border-amber-500/40 text-amber-300',
  ERROR: 'border-red-500/40 text-red-300',
};

export function StatusChip({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-xs ${
        STATUS_STYLES[status] ?? 'border-[var(--border)] text-[var(--muted)]'
      }`}
    >
      {status.replaceAll('_', ' ')}
    </span>
  );
}

export function LevelChip({ level }: { level: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${
        LEVEL_STYLES[level] ?? 'border-[var(--border)] text-[var(--muted)]'
      }`}
    >
      {level}
    </span>
  );
}

export function InlineError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
    >
      {children}
    </div>
  );
}

export function InlineNotice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
      {children}
    </div>
  );
}

export function SkeletonRows({ rows = 3, columns }: { rows?: number; columns: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <tr key={rowIndex} className="border-t border-[var(--border)]">
          {Array.from({ length: columns }).map((__, columnIndex) => (
            <td key={columnIndex} className="px-4 py-3">
              <div className="h-3 w-full max-w-32 animate-pulse rounded bg-[var(--border)]" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-6 text-center text-[var(--muted)]">
        {children}
      </td>
    </tr>
  );
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined) return '—';
  if (durationMs < 1000) return `${durationMs} ms`;
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

export function formatBytes(sizeBytes: string | number): string {
  const bytes = Number(sizeBytes);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function JsonBlock({ value }: { value: unknown }) {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (!text) return null;
  return (
    <pre className="max-h-80 overflow-auto rounded-md border border-[var(--border)] bg-[var(--background)] p-3 text-xs text-[var(--muted)]">
      {text}
    </pre>
  );
}

export function errorText(error: unknown): string | null {
  if (error === null || error === undefined) return null;
  if (typeof error === 'string') return error;
  const text = JSON.stringify(error, null, 2);
  return text ?? String(error);
}
