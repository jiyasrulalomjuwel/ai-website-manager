import type { ScheduleType } from '@aiwm/shared';

export interface ScheduleTiming {
  scheduleType: ScheduleType;
  cronExpression?: string | null;
  runAt?: Date | null;
  timezone: string;
}

const CRON_BASED: readonly ScheduleType[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'];

export class CronConfigError extends Error {
  readonly code = 'INVALID_CRON_CONFIG';
}

/**
 * Computes the next UTC run instant for a schedule.
 * All cron-based types (DAILY/WEEKLY/MONTHLY/CRON) use `cronExpression`;
 * the UI builder generates the expression for the friendly types.
 *
 * DST: nonexistent local times (spring-forward gap) shift forward to the next
 * valid instant. For ambiguous local times (fall-back) cron-parser selects the
 * first occurrence and then skips the repeated second occurrence, so a
 * schedule fires once that day. We accept the library behavior rather than
 * normalizing it.
 */
export async function computeNextRun(timing: ScheduleTiming, from = new Date()): Promise<Date | null> {
  if (timing.scheduleType === 'MANUAL' || timing.scheduleType === 'EVENT') return null;

  if (timing.scheduleType === 'ONE_TIME') {
    if (!timing.runAt) throw new CronConfigError('runAt is required for one-time schedules');
    return timing.runAt.getTime() > from.getTime() ? timing.runAt : null;
  }

  if (!CRON_BASED.includes(timing.scheduleType)) {
    throw new CronConfigError(`Unsupported schedule type: ${timing.scheduleType}`);
  }
  if (!timing.cronExpression) {
    throw new CronConfigError('cronExpression is required');
  }
  return nextCronOccurrence(timing.cronExpression, timing.timezone, from);
}

/** Exposed separately so the dispatcher and tests share one implementation. */
export async function nextCronOccurrence(
  expression: string,
  timezone: string,
  from = new Date(),
): Promise<Date> {
  const { CronExpressionParser } = await import('cron-parser');
  try {
    const interval = CronExpressionParser.parse(expression, {
      currentDate: from,
      tz: timezone,
    });
    return interval.next().toDate();
  } catch (error) {
    throw new CronConfigError(
      `Invalid cron expression or timezone: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Validates that an IANA timezone is accepted by the cron engine. */
export async function isValidTimezone(timezone: string): Promise<boolean> {
  try {
    await nextCronOccurrence('0 0 * * *', timezone);
    return true;
  } catch {
    return false;
  }
}

/** Returns the next N occurrences for the schedule preview in the UI. */
export async function nextOccurrences(
  timing: ScheduleTiming,
  count: number,
  from = new Date(),
): Promise<Date[]> {
  const results: Date[] = [];
  let cursor = from;
  for (let index = 0; index < count; index += 1) {
    const next = await computeNextRun(timing, cursor);
    if (!next) break;
    results.push(next);
    cursor = next;
  }
  return results;
}
