import { describe, expect, it } from 'vitest';
import { computeNextRun, CronConfigError, isValidTimezone, nextOccurrences } from './cron';

describe('computeNextRun', () => {
  it('returns null for manual and event schedules', async () => {
    expect(await computeNextRun({ scheduleType: 'MANUAL', timezone: 'UTC' })).toBeNull();
    expect(await computeNextRun({ scheduleType: 'EVENT', timezone: 'UTC' })).toBeNull();
  });

  it('returns the one-time instant only when it is in the future', async () => {
    const runAt = new Date('2026-06-01T10:00:00Z');
    expect(
      await computeNextRun(
        { scheduleType: 'ONE_TIME', runAt, timezone: 'UTC' },
        new Date('2026-05-01T00:00:00Z'),
      ),
    ).toEqual(runAt);
    expect(
      await computeNextRun(
        { scheduleType: 'ONE_TIME', runAt, timezone: 'UTC' },
        new Date('2026-07-01T00:00:00Z'),
      ),
    ).toBeNull();
  });

  it('computes cron occurrences in the schedule timezone (Asia/Dhaka, no DST)', async () => {
    const next = await computeNextRun(
      { scheduleType: 'DAILY', cronExpression: '0 6 * * *', timezone: 'Asia/Dhaka' },
      new Date('2026-01-01T00:00:00Z'),
    );
    // 06:00 Asia/Dhaka == 00:00 UTC; strictly after the "from" instant.
    expect(next?.toISOString()).toBe('2026-01-02T00:00:00.000Z');
  });

  it('handles the New York spring-forward DST gap', async () => {
    const next = await computeNextRun(
      { scheduleType: 'DAILY', cronExpression: '30 2 * * *', timezone: 'America/New_York' },
      new Date('2026-03-08T06:30:00Z'), // 01:30 EST, 2:30 does not exist that day
    );
    // cron-parser shifts the nonexistent 02:30 forward across the spring-forward gap (03:30 EDT).
    expect(next?.toISOString()).toBe('2026-03-08T07:30:00.000Z');
  });

  it('documents the New York fall-back ambiguity (cron-parser behavior)', async () => {
    // 2026-11-01: 01:30 occurs twice in America/New_York (EDT then EST).
    // cron-parser selects the first occurrence...
    const before = await computeNextRun(
      { scheduleType: 'DAILY', cronExpression: '30 1 * * *', timezone: 'America/New_York' },
      new Date('2026-11-01T04:00:00Z'),
    );
    expect(before?.toISOString()).toBe('2026-11-01T05:30:00.000Z');
    // ...and then skips the repeated second occurrence, jumping to the next day.
    const after = await computeNextRun(
      { scheduleType: 'DAILY', cronExpression: '30 1 * * *', timezone: 'America/New_York' },
      new Date('2026-11-01T05:30:00Z'),
    );
    expect(after?.toISOString()).toBe('2026-11-02T06:30:00.000Z');
  });

  it('rejects missing or invalid cron config', async () => {
    await expect(
      computeNextRun({ scheduleType: 'CRON', timezone: 'UTC' }),
    ).rejects.toBeInstanceOf(CronConfigError);
    await expect(
      computeNextRun({ scheduleType: 'CRON', cronExpression: 'not a cron', timezone: 'UTC' }),
    ).rejects.toBeInstanceOf(CronConfigError);
  });

  it('validates IANA timezones', async () => {
    expect(await isValidTimezone('Asia/Dhaka')).toBe(true);
    expect(await isValidTimezone('Mars/Olympus')).toBe(false);
  });

  it('previews multiple occurrences', async () => {
    const occurrences = await nextOccurrences(
      { scheduleType: 'DAILY', cronExpression: '0 6 * * *', timezone: 'UTC' },
      3,
      new Date('2026-01-01T00:00:01Z'),
    );
    expect(occurrences.map((date) => date.toISOString())).toEqual([
      '2026-01-01T06:00:00.000Z',
      '2026-01-02T06:00:00.000Z',
      '2026-01-03T06:00:00.000Z',
    ]);
  });
});
