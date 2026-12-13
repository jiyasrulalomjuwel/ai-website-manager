/** Error codes that must never be retried (bad input, policy or configuration). */
const PERMANENT_CODES = new Set([
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'WEBSITE_NOT_FOUND',
  'CONNECTION_NOT_FOUND',
  'PATH_ESCAPE',
  'BUDGET_EXCEEDED',
  'MODEL_NOT_AVAILABLE',
  'INVALID_AGENT_OUTPUT',
  'APPROVAL_INVALID',
  'INVALID_TASK_TRANSITION',
  'SYNC_LIMIT_EXCEEDED',
]);

/** Network/transient codes that should be retried. */
const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'RUNTIME_UNAVAILABLE',
  'SESSION_INIT_FAILED',
  'TCP_TIMEOUT',
  'DNS_FAILURE',
  'WEBSITE_BUSY',
]);

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 30_000,
  maxDelayMs: 10 * 60_000,
};

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Merges a stored (possibly partial or malformed) retry policy with the
 * defaults and clamps it to safe bounds. Used by the queue producer so BullMQ
 * attempts/backoff always follow the schedule's merged policy.
 */
export function resolveRetryPolicy(input?: unknown): RetryPolicy {
  const source = (input && typeof input === 'object' ? input : {}) as Partial<RetryPolicy>;
  const maxAttempts = boundedNumber(source.maxAttempts, 1, 10, DEFAULT_RETRY_POLICY.maxAttempts);
  const baseDelayMs = boundedNumber(
    source.baseDelayMs,
    1_000,
    10 * 60_000,
    DEFAULT_RETRY_POLICY.baseDelayMs,
  );
  const maxDelayMs = boundedNumber(
    source.maxDelayMs,
    baseDelayMs,
    60 * 60_000,
    Math.max(baseDelayMs, DEFAULT_RETRY_POLICY.maxDelayMs),
  );
  return { maxAttempts, baseDelayMs, maxDelayMs };
}

export function isRetryableError(error: unknown): boolean {
  if (!error) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (PERMANENT_CODES.has(code)) return false;
    if (RETRYABLE_CODES.has(code)) return true;
  }
  if (typeof (error as { retryable?: unknown }).retryable === 'boolean') {
    return (error as { retryable: boolean }).retryable;
  }
  // Unknown errors default to retryable so transient infrastructure failures are not lost.
  return true;
}

/** Exponential backoff with jitter, capped by the policy. */
export function retryDelayMs(attempt: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): number {
  const exponential = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.min(5_000, exponential * 0.2));
  return exponential + jitter;
}
