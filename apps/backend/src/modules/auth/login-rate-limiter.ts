import { Injectable } from '@nestjs/common';
import { AppError, ErrorCodes } from '@aiwm/shared';

interface AttemptRecord {
  count: number;
  resetAt: number;
}

/**
 * In-memory auth throttle. A single backend instance is the local-first deployment;
 * distributed throttling moves to Redis in M11 hardening.
 *
 * Two buckets guard login: per email+IP (5 failures / 15 min) and per IP
 * (20 failures / 15 min). Registration consumes the per-IP bucket too, since
 * account creation is the expensive argon2 path as well. Expired entries are
 * swept periodically and the map is capped so it cannot grow without bound.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly attempts = new Map<string, AttemptRecord>();
  private readonly windowMs = 15 * 60_000;
  private readonly loginMaxAttempts = 5;
  private readonly ipMaxAttempts = 20;
  private readonly maxEntries = 10_000;
  private readonly sweepIntervalMs = 60_000;
  private lastSweepAt = 0;

  assertLoginAllowed(email: string, ip: string | undefined): void {
    this.sweep();
    this.assertAllowed(this.loginKey(email, ip), this.loginMaxAttempts);
    this.assertAllowed(this.ipKey(ip), this.ipMaxAttempts);
  }

  recordLoginFailure(email: string, ip: string | undefined): void {
    this.sweep();
    this.record(this.loginKey(email, ip));
    this.record(this.ipKey(ip));
  }

  resetLogin(email: string, ip: string | undefined): void {
    this.attempts.delete(this.loginKey(email, ip));
  }

  assertRegistrationAllowed(ip: string | undefined): void {
    this.sweep();
    this.assertAllowed(this.ipKey(ip), this.ipMaxAttempts);
  }

  recordRegistrationAttempt(ip: string | undefined): void {
    this.sweep();
    this.record(this.ipKey(ip));
  }

  private loginKey(email: string, ip: string | undefined): string {
    return `login:${email}:${ip ?? 'unknown'}`;
  }

  private ipKey(ip: string | undefined): string {
    return `ip:${ip ?? 'unknown'}`;
  }

  private assertAllowed(key: string, maxAttempts: number): void {
    const record = this.attempts.get(key);
    if (record && record.resetAt <= Date.now()) {
      this.attempts.delete(key);
      return;
    }
    if (record && record.count >= maxAttempts) {
      throw new AppError(
        ErrorCodes.RATE_LIMITED,
        'Too many authentication attempts. Try again later.',
        429,
      );
    }
  }

  private record(key: string): void {
    const now = Date.now();
    const record = this.attempts.get(key);
    if (!record || record.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    record.count += 1;
  }

  private sweep(now = Date.now()): void {
    if (now - this.lastSweepAt < this.sweepIntervalMs && this.attempts.size < this.maxEntries) {
      return;
    }
    this.lastSweepAt = now;
    for (const [key, record] of this.attempts) {
      if (record.resetAt <= now) this.attempts.delete(key);
    }
    // Hard bound: evict oldest entries if a burst outpaces the window.
    while (this.attempts.size > this.maxEntries) {
      const oldest = this.attempts.keys().next().value;
      if (oldest === undefined) break;
      this.attempts.delete(oldest);
    }
  }
}
