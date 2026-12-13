import { Injectable } from '@nestjs/common';
import { Prisma, type TaskRunEvent } from '@aiwm/database';
import { PrismaService } from '../../database/prisma.service.js';

export type TaskEventLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface AppendTaskEventInput {
  level?: TaskEventLevel;
  eventType: string;
  message: string;
  payload?: unknown;
}

const UNIQUE_VIOLATION = 'P2002';

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === UNIQUE_VIOLATION;
}

/**
 * Append-only task run event log. `seq` is monotonic per run and computed as
 * max+1 inside a transaction; a concurrent writer can still win the race, so a
 * unique violation on (taskRunId, seq) is retried exactly once.
 */
@Injectable()
export class TaskEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async append(taskRunId: string, event: AppendTaskEventInput): Promise<TaskRunEvent> {
    const write = (): Promise<TaskRunEvent> =>
      this.prisma.$transaction(async (tx) => {
        const aggregate = await tx.taskRunEvent.aggregate({
          where: { taskRunId },
          _max: { seq: true },
        });
        const seq = (aggregate._max.seq ?? 0) + 1;
        return tx.taskRunEvent.create({
          data: {
            taskRunId,
            seq,
            level: event.level ?? 'INFO',
            eventType: event.eventType,
            message: event.message,
            ...(event.payload === undefined
              ? {}
              : { payload: event.payload as Prisma.InputJsonValue }),
          },
        });
      });

    try {
      return await write();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return write();
    }
  }
}
