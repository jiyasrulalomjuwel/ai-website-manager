import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETRY_POLICY,
  isRetryableError,
  resolveRetryPolicy,
  retryDelayMs,
} from './retry';

describe('retry policy', () => {
  it('does not retry permanent errors', () => {
    expect(isRetryableError({ code: 'VALIDATION_FAILED' })).toBe(false);
    expect(isRetryableError({ code: 'BUDGET_EXCEEDED' })).toBe(false);
    expect(isRetryableError({ code: 'FORBIDDEN' })).toBe(false);
  });

  it('retries transient errors', () => {
    expect(isRetryableError({ code: 'ECONNRESET' })).toBe(true);
    expect(isRetryableError({ code: 'TCP_TIMEOUT' })).toBe(true);
    expect(isRetryableError(new Error('socket hang up'))).toBe(true);
  });

  it('honours an explicit retryable flag', () => {
    expect(isRetryableError({ retryable: false })).toBe(false);
    expect(isRetryableError({ retryable: true })).toBe(true);
  });

  it('merges partial retry policies over the defaults and clamps bad values', () => {
    expect(resolveRetryPolicy()).toEqual(DEFAULT_RETRY_POLICY);
    expect(resolveRetryPolicy({ maxAttempts: 5, baseDelayMs: 2_000 })).toEqual({
      maxAttempts: 5,
      baseDelayMs: 2_000,
      maxDelayMs: DEFAULT_RETRY_POLICY.maxDelayMs,
    });
    expect(resolveRetryPolicy({ maxAttempts: 0, baseDelayMs: -1, maxDelayMs: 'nope' })).toEqual({
      maxAttempts: 1,
      baseDelayMs: 1_000,
      maxDelayMs: DEFAULT_RETRY_POLICY.maxDelayMs,
    });
  });

  it('grows exponentially and stays capped', () => {
    const first = retryDelayMs(1, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 });
    const later = retryDelayMs(10, { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 });
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(first).toBeLessThan(1200);
    expect(later).toBeLessThanOrEqual(6000);
  });
});
