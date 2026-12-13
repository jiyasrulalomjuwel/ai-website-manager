'use client';

import { secondaryButtonClass } from '@/components/ui';

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  itemLabel?: string;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  disabled = false,
  itemLabel = 'item',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
      <span>
        {total} {itemLabel}
        {total === 1 ? '' : 's'} · page {page} of {totalPages}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1 || disabled}
        >
          Previous
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages || disabled}
        >
          Next
        </button>
      </div>
    </div>
  );
}
