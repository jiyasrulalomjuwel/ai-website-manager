import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue, RedisConnection } from 'bullmq';
import { parseRedisUrl, type AppConfig } from '@aiwm/shared';
import {
  cancelChannel,
  DEFAULT_RETRY_POLICY,
  syncJobId,
  SYNC_QUEUE,
  taskJobId,
  TASK_QUEUE,
  type RetryPolicy,
  type SyncTaskJobData,
  type TaskJobData,
} from '@aiwm/task-engine';
import { APP_CONFIG } from '../../config/config.module.js';

const DEFAULT_JOB_OPTIONS = {
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const;

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Clamps a merged retry policy before it is handed to BullMQ. */
function normalizeRetryPolicy(input?: Partial<RetryPolicy>): RetryPolicy {
  const source = input ?? {};
  const maxAttempts = boundedNumber(
    source.maxAttempts,
    1,
    10,
    DEFAULT_RETRY_POLICY.maxAttempts,
  );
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

/**
 * Producer for the task and sync queues plus the cancellation signal channel.
 * Queues and the Redis connection are created lazily so processes and tests
 * that never enqueue work do not need Redis.
 */
@Injectable()
export class TaskQueues implements OnModuleDestroy {
  private taskQueue?: Queue<TaskJobData>;
  private syncQueue?: Queue<SyncTaskJobData>;
  private cancelConnection?: RedisConnection;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async enqueueTask(
    taskRunId: string,
    retryPolicy: RetryPolicy = DEFAULT_RETRY_POLICY,
  ): Promise<void> {
    const policy = normalizeRetryPolicy(retryPolicy);
    await this.getTaskQueue().add(
      'run',
      { taskRunId },
      {
        ...DEFAULT_JOB_OPTIONS,
        jobId: taskJobId(taskRunId),
        attempts: policy.maxAttempts,
        backoff: { type: 'exponential', delay: policy.baseDelayMs },
      },
    );
  }

  async enqueueSync(
    data: SyncTaskJobData,
    retryPolicy: RetryPolicy = DEFAULT_RETRY_POLICY,
  ): Promise<void> {
    const policy = normalizeRetryPolicy(retryPolicy);
    await this.getSyncQueue().add(
      'run',
      data,
      {
        ...DEFAULT_JOB_OPTIONS,
        jobId: syncJobId(data.syncRunId),
        attempts: policy.maxAttempts,
        backoff: { type: 'exponential', delay: policy.baseDelayMs },
      },
    );
  }

  async removeTaskJob(taskRunId: string): Promise<void> {
    const job = await this.getTaskQueue().getJob(taskJobId(taskRunId));
    await job?.remove();
  }

  async removeSyncJob(syncRunId: string): Promise<void> {
    const job = await this.getSyncQueue().getJob(syncJobId(syncRunId));
    await job?.remove();
  }

  /** Publishes the cancellation signal consumed by running workers (TTL 1h). */
  async requestCancel(taskRunId: string): Promise<void> {
    this.cancelConnection ??= new RedisConnection(parseRedisUrl(this.config.REDIS_URL));
    const client = await this.cancelConnection.client;
    await client.set(cancelChannel(taskRunId), '1', { EX: 3600 });
  }

  async onModuleDestroy(): Promise<void> {
    await this.taskQueue?.close();
    await this.syncQueue?.close();
    await this.cancelConnection?.close();
  }

  private getTaskQueue(): Queue<TaskJobData> {
    this.taskQueue ??= new Queue<TaskJobData>(TASK_QUEUE, {
      connection: parseRedisUrl(this.config.REDIS_URL),
    });
    return this.taskQueue;
  }

  private getSyncQueue(): Queue<SyncTaskJobData> {
    this.syncQueue ??= new Queue<SyncTaskJobData>(SYNC_QUEUE, {
      connection: parseRedisUrl(this.config.REDIS_URL),
    });
    return this.syncQueue;
  }
}
