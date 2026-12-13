import { WebsiteTypes } from '@aiwm/shared';

export const inputClass =
  'w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]';

export const buttonClass =
  'rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white disabled:opacity-60';

export const secondaryButtonClass =
  'rounded-md border border-[var(--border)] px-3 py-2 text-sm hover:border-[var(--accent)] disabled:opacity-60';

export const cardClass = 'rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4';

export function formatWebsiteType(type: string): string {
  return type
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export const WEBSITE_TYPE_OPTIONS = WebsiteTypes;
