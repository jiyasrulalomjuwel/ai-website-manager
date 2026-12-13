import { ApiError } from './api';

function flattenDetails(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const parts = value.map(flattenDetails).filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>)
      .map(([key, nested]) => {
        const text = flattenDetails(nested);
        return text ? `${key}: ${text}` : null;
      })
      .filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join('; ') : null;
  }
  return null;
}

/** Human readable message for API or network errors, including validation details. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    const details = flattenDetails(error.details);
    return details ? `${error.message} (${details})` : error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}
