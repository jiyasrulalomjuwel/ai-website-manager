import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  parseRedisUrl,
  QUEUE_NAMES,
  type AppConfig,
  type SyncJobData,
} from '@aiwm/shared';
import { APP_CONFIG } from '../../config/config.module.js';

export const WEBSITE_LOCK_PREFIX = 'lock:website:';
const RELEASE_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** Minimal Redis surface needed for the website lease (the BullMQ client satisfies it). */
interface LockClient {
  set(key: string, value: string, mode: 'PX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/**
 * Producer for the sync queue. The queue is created lazily so that processes
 * and tests that never enqueue sync work do not need Redis.
 */
@Injectable()
export class SyncQueue implements OnModuleDestroy {
  private queue?: Queue<SyncJobData>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async enqueue(syncRunId: string): Promise<void> {
    await this.getQueue().add('run', { syncRunId }, {
      jobId: `sync-${syncRunId}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }

  /**
   * Acquires the per-website lease shared with the worker. Returns the lease
   * token, or null when another sync/workspace operation holds it.
   */
  async acquireWebsiteLease(websiteId: string, ttlMs = 30_000): Promise<string | null> {
    const client = await this.lockClient();
    const token = randomUUID();
    const result = await client.set(`${WEBSITE_LOCK_PREFIX}${websiteId}`, token, 'PX', ttlMs, 'NX');
    return result === 'OK' ? token : null;
  }

  async releaseWebsiteLease(websiteId: string, token: string): Promise<void> {
    const client = await this.lockClient();
    await client.eval(RELEASE_SCRIPT, 1, `${WEBSITE_LOCK_PREFIX}${websiteId}`, token);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }

  private async lockClient(): Promise<LockClient> {
    const client = await this.getQueue().getBackend().client;
    return client as unknown as LockClient;
  }

  private getQueue(): Queue<SyncJobData> {
    this.queue ??= new Queue<SyncJobData>(QUEUE_NAMES.SYNC, {
      connection: parseRedisUrl(this.config.REDIS_URL),
    });
    return this.queue;
  }
}
