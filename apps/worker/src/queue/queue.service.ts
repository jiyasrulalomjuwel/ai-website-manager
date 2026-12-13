import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppConfig } from '@aiwm/shared';
import { APP_CONFIG } from '../config/config.module.js';
import { WORKER_PROFILE_SET, type WorkerProfile } from '../config/worker-profiles.js';
import { SCHEDULER_QUEUE } from './queue.constants.js';

@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private queueConnection?: Redis;
  private workerConnection?: Redis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WORKER_PROFILE_SET) private readonly profiles: WorkerProfile[],
  ) {}

  onModuleInit(): void {
    if (!this.profiles.includes('scheduler')) {
      this.logger.log('Scheduler profile disabled; scheduler queue not started');
      return;
    }
    this.queueConnection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    this.workerConnection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });

    this.queue = new Queue(SCHEDULER_QUEUE, { connection: this.queueConnection });
    this.worker = new Worker(
      SCHEDULER_QUEUE,
      async (job: Job) => {
        this.logger.log(`Received no-op job ${job.name} (${job.id ?? 'no-id'})`);
        return { ok: true };
      },
      { connection: this.workerConnection, concurrency: 1 },
    );

    this.worker.on('failed', (job, error) => {
      this.logger.error(`Job ${job?.id ?? 'unknown'} failed: ${error.message}`);
    });
    this.logger.log(`No-op queue "${SCHEDULER_QUEUE}" registered`);
  }

  async onModuleDestroy(): Promise<void> {
    // Close every handle even if an earlier close rejects, so SIGTERM cannot
    // hang the process on a half-closed connection.
    try {
      await this.worker?.close();
    } finally {
      try {
        await this.queue?.close();
      } finally {
        this.workerConnection?.disconnect();
        this.queueConnection?.disconnect();
      }
    }
  }
}
