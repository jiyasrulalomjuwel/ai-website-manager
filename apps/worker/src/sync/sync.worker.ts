import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import {
  createConnector,
  type ConnectorFactory,
  type RemoteConnector,
} from '@aiwm/remote-connectors';
import { Prisma, type SyncRun } from '@aiwm/database';
import { connectorConfigFromConnection, SyncEngine, type SyncRunStats } from '@aiwm/site-sync';
import type { SecretStore } from '@aiwm/security';
import { resolveStoragePath, type AppConfig, type TaskStatus } from '@aiwm/shared';
import {
  cancelChannel,
  isTerminal,
  SYNC_QUEUE,
  type SyncTaskJobData,
} from '@aiwm/task-engine';
import { APP_CONFIG } from '../config/config.module.js';
import { WORKER_PROFILE_SET, type WorkerProfile } from '../config/worker-profiles.js';
import { PrismaService } from '../database/prisma.service.js';
import { SECRET_STORE } from '../secrets/secrets.module.js';
import { appendEvent, failurePayload, transition } from '../tasks/task-lifecycle.js';
import {
  finalizeFailedJob,
  isFinalAttemptAfterFailure,
  isFinalAttemptInProcessor,
  type FailureFinalizerPrisma,
} from '../tasks/job-failure.js';
import { assertHostAllowed } from './host-guard.js';
import { WebsiteLease } from './website-lease.js';

@Injectable()
export class SyncWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SyncWorkerService.name);
  private connection?: Redis;
  private commandConnection?: Redis;
  private worker?: Worker<SyncTaskJobData>;
  private lease?: WebsiteLease;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SECRET_STORE) private readonly secrets: SecretStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(WORKER_PROFILE_SET) private readonly profiles: WorkerProfile[],
  ) {}

  onModuleInit(): void {
    if (!this.profiles.includes('sync')) {
      this.logger.log('Sync profile disabled; sync consumer not started');
      return;
    }
    this.connection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    this.commandConnection = new Redis(this.config.REDIS_URL, { maxRetriesPerRequest: null });
    this.lease = new WebsiteLease(this.commandConnection);
    this.worker = new Worker<SyncTaskJobData>(SYNC_QUEUE, async (job) => this.handle(job), {
      connection: this.connection,
      concurrency: 2,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(`Sync job ${job?.id ?? 'unknown'} failed: ${error.message}`, error.stack);
      if (job && isFinalAttemptAfterFailure(job)) {
        void finalizeFailedJob(
          this.prisma as unknown as FailureFinalizerPrisma,
          job,
          error,
        ).catch((finalizeError: unknown) => {
          this.logger.error(
            `Could not finalize failed sync job ${job.id ?? 'unknown'}: ${
              finalizeError instanceof Error ? finalizeError.message : String(finalizeError)
            }`,
          );
        });
      }
    });
    this.logger.log(`Sync worker listening on "${SYNC_QUEUE}"`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    this.connection?.disconnect();
    this.commandConnection?.disconnect();
  }

  private async handle(job: Job<SyncTaskJobData>): Promise<void> {
    if (job.data.taskRunId) {
      await this.handleTaskLinked(job, job.data.taskRunId);
      return;
    }
    await this.runStandalone(job);
  }

  /** Legacy standalone sync job (no task run attached). */
  private async runStandalone(job: Job<SyncTaskJobData>): Promise<void> {
    const run = await this.prisma.syncRun.findUnique({
      where: { id: job.data.syncRunId },
      include: { website: { include: { connection: true } } },
    });
    if (!run) return;

    if (run.status === 'FAILED' && job.attemptsMade > 0) {
      // The engine marks the run FAILED before rethrowing; reopen it so the
      // BullMQ retry can claim it again.
      await this.prisma.syncRun.update({
        where: { id: run.id },
        data: { status: 'PENDING', finishedAt: null, error: Prisma.JsonNull },
      });
    } else if (run.status !== 'PENDING') {
      return;
    }

    try {
      const stats = await this.withWebsiteLease(run.websiteId, () => this.executeSync(run.id));
      this.logger.log(
        `Standalone sync ${run.id} finished: ${stats.downloaded} downloaded, ${stats.conflicts} conflicts`,
      );
    } catch (error) {
      const failure = failurePayload(error);
      if (!failure.retryable) {
        // Stop BullMQ from retrying a permanent failure.
        await this.prisma.syncRun
          .updateMany({
            where: { id: run.id, status: { in: ['PENDING', 'RUNNING'] } },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              error: failure as unknown as Prisma.InputJsonValue,
            },
          })
          .catch(() => undefined);
        throw new UnrecoverableError(failure.message);
      }
      throw error;
    }
  }

  private async handleTaskLinked(job: Job<SyncTaskJobData>, taskRunId: string): Promise<void> {
    let taskRun = await this.prisma.taskRun.findUnique({ where: { id: taskRunId } });
    if (!taskRun || isTerminal(taskRun.executionStatus as TaskStatus)) return;

    const syncRun = await this.prisma.syncRun.findUnique({ where: { id: job.data.syncRunId } });
    if (!syncRun) {
      const failure = { code: 'NOT_FOUND', message: `Sync run not found: ${job.data.syncRunId}` };
      await appendEvent(this.prisma, taskRunId, {
        level: 'ERROR',
        eventType: 'ERROR',
        message: failure.message,
        payload: { ...failure, retryable: false },
      });
      const from = taskRun.executionStatus as TaskStatus;
      if (from === 'PENDING') {
        await transition(this.prisma, taskRunId, 'PENDING', 'QUEUED');
      }
      if (from === 'PENDING' || from === 'QUEUED') {
        await transition(this.prisma, taskRunId, 'QUEUED', 'FAILED', { error: failure });
      } else if (from === 'RUNNING') {
        await transition(this.prisma, taskRunId, 'RUNNING', 'FAILED', { error: failure });
      }
      return;
    }

    if (await this.isCancelRequested(taskRunId)) {
      await this.cancelTaskLinked(syncRun, taskRunId);
      return;
    }

    if (taskRun.executionStatus === 'PENDING') {
      // The producer may deliver the job before it flips PENDING -> QUEUED.
      // Be defensive and perform the guarded transition here instead of
      // silently dropping the job.
      const queued = await transition(this.prisma, taskRunId, 'PENDING', 'QUEUED');
      if (!queued) {
        taskRun = await this.prisma.taskRun.findUnique({ where: { id: taskRunId } });
        if (!taskRun || isTerminal(taskRun.executionStatus as TaskStatus)) return;
      } else {
        taskRun = await this.prisma.taskRun.findUniqueOrThrow({ where: { id: taskRunId } });
      }
    }

    if (taskRun.executionStatus === 'QUEUED') {
      const started = await transition(this.prisma, taskRunId, 'QUEUED', 'RUNNING');
      if (!started) return;
      await appendEvent(this.prisma, taskRunId, {
        eventType: 'STEP',
        message: `Sync run ${syncRun.id} started`,
      });
    } else if (taskRun.executionStatus === 'RUNNING') {
      if (job.attemptsMade < 1) {
        this.logger.warn(`Task run ${taskRunId} is already RUNNING; skipping duplicate delivery`);
        return;
      }
      await appendEvent(this.prisma, taskRunId, {
        eventType: 'STEP',
        message: `Resuming sync run ${syncRun.id} after retry (attempt ${job.attemptsMade + 1})`,
      });
      if (syncRun.status === 'FAILED') {
        // SyncEngine marks the sync run FAILED before rethrowing a retryable
        // error; reopen it so the retry can claim it again.
        await this.prisma.syncRun.update({
          where: { id: syncRun.id },
          data: { status: 'PENDING', finishedAt: null, error: Prisma.JsonNull },
        });
      }
    } else {
      return;
    }

    if (syncRun.status === 'COMPLETED') {
      const summary = this.summaryFromStats(syncRun);
      const succeeded = await transition(this.prisma, taskRunId, 'RUNNING', 'SUCCEEDED', {
        resultSummary: summary,
      });
      if (succeeded) {
        await appendEvent(this.prisma, taskRunId, {
          eventType: 'STATE',
          message: 'Task succeeded',
          payload: summary,
        });
      }
      return;
    }

    if (syncRun.status === 'CANCELLED') {
      const cancelled = await transition(this.prisma, taskRunId, 'RUNNING', 'CANCELLED');
      if (cancelled) {
        await appendEvent(this.prisma, taskRunId, {
          eventType: 'STATE',
          message: 'Task cancelled',
        });
      }
      return;
    }

    try {
      const stats = await this.withWebsiteLease(syncRun.websiteId, () =>
        this.executeSync(syncRun.id, taskRunId),
      );

      // Cancellation may have arrived while the engine was running. Reconcile
      // before writing success so a CANCELLED run is never overwritten.
      const finalSyncRun = await this.prisma.syncRun.findUnique({
        where: { id: syncRun.id },
        select: { status: true },
      });
      if (
        finalSyncRun?.status === 'CANCELLED' ||
        (await this.isCancelRequested(taskRunId))
      ) {
        await this.reconcileCancelled(syncRun.id, taskRunId);
        return;
      }

      const summary = {
        downloaded: stats.downloaded,
        conflicts: stats.conflicts,
        commitHash: stats.commitHash ?? null,
      };
      const succeeded = await transition(this.prisma, taskRunId, 'RUNNING', 'SUCCEEDED', {
        resultSummary: summary,
      });
      if (succeeded) {
        await appendEvent(this.prisma, taskRunId, {
          eventType: 'STATE',
          message: 'Task succeeded',
          payload: summary,
        });
      }
    } catch (error) {
      if (await this.isCancelRequested(taskRunId)) {
        await this.reconcileCancelled(syncRun.id, taskRunId);
        return;
      }

      const failure = failurePayload(error);
      if (failure.retryable && !isFinalAttemptInProcessor(job)) {
        await appendEvent(this.prisma, taskRunId, {
          level: 'WARN',
          eventType: 'ERROR',
          message: `Retryable failure: ${failure.message}`,
          payload: failure,
        });
        throw error;
      }

      await appendEvent(this.prisma, taskRunId, {
        level: 'ERROR',
        eventType: 'ERROR',
        message: failure.message,
        payload: failure,
      });
      const failed = await transition(this.prisma, taskRunId, 'RUNNING', 'FAILED', {
        error: failure,
      });
      if (failed) {
        await appendEvent(this.prisma, taskRunId, {
          eventType: 'STATE',
          message: 'Task failed',
          payload: failure,
        });
      }
      if (failure.retryable) throw error;
    }
  }

  private async withWebsiteLease<T>(
    websiteId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (!this.lease) {
      throw Object.assign(new Error('Sync worker lease is not initialized'), {
        code: 'WEBSITE_BUSY',
        retryable: true,
      });
    }
    const handle = await this.lease.acquire(websiteId);
    if (!handle) {
      throw Object.assign(
        new Error(`Website ${websiteId} is busy with another sync or workspace operation`),
        { code: 'WEBSITE_BUSY', retryable: true },
      );
    }
    try {
      return await fn();
    } finally {
      await handle.release();
    }
  }

  private async executeSync(syncRunId: string, taskRunId?: string): Promise<SyncRunStats> {
    const run = await this.prisma.syncRun.findUnique({
      where: { id: syncRunId },
      include: { website: { include: { connection: true } } },
    });
    if (!run) throw new Error(`Sync run not found: ${syncRunId}`);
    const connection = run.website.connection;
    if (!connection) throw new Error('No remote connection configured for website');

    if (connection.connectionStatus !== 'OK' && !connection.hostKeyFingerprint) {
      throw Object.assign(
        new Error('Remote connection is not verified; test it before syncing'),
        { code: 'CONNECTION_NOT_VERIFIED', retryable: false },
      );
    }
    await assertHostAllowed(
      connection.hostname,
      connection.port,
      this.config.ALLOW_PRIVATE_WEBSITE_HOSTS,
      this.logger,
    );

    const { plaintext } = await this.secrets.read(connection.secretReference);
    const credentials = JSON.parse(plaintext) as {
      password?: string;
      privateKey?: string;
      passphrase?: string;
    };

    let connector: RemoteConnector | undefined;
    const connectorFactory: ConnectorFactory = (connectorConfig) => {
      connector = createConnector(connectorConfig);
      return connector;
    };

    const engine = new SyncEngine({
      prisma: this.prisma,
      workspaceRoot: resolveStoragePath(this.config.WORKSPACE_ROOT),
      connectorFactory,
      connectorConfig: connectorConfigFromConnection(connection, credentials),
    });

    const abort = new AbortController();
    const cancelPoll = taskRunId
      ? setInterval(() => {
          void this.isCancelRequested(taskRunId).then((requested) => {
            if (requested) abort.abort();
          });
        }, 2_000)
      : undefined;
    cancelPoll?.unref?.();

    try {
      // TODO(M10): drop the cast once @aiwm/site-sync exposes run(id, { signal }).
      const runWithOptions = engine.run as (
        id: string,
        options?: { signal?: AbortSignal },
      ) => Promise<SyncRunStats>;
      return await runWithOptions.call(engine, run.id, { signal: abort.signal });
    } finally {
      if (cancelPoll) clearInterval(cancelPoll);
      // TOFU: when the host was unpinned, persist the fingerprint observed on
      // this connection (compare-and-set so we never overwrite a newer pin).
      const fingerprint = connector?.getHostKeyFingerprint?.();
      if (fingerprint && !connection.hostKeyFingerprint) {
        const pinned = await this.prisma.websiteConnection
          .updateMany({
            where: { id: connection.id, hostKeyFingerprint: null },
            data: { hostKeyFingerprint: fingerprint },
          })
          .catch(() => ({ count: 0 }));
        if (pinned.count > 0) {
          this.logger.warn(
            `Pinned TOFU host key ${fingerprint} for connection ${connection.id} (${connection.hostname}:${connection.port})`,
          );
          if (taskRunId) {
            await appendEvent(this.prisma, taskRunId, {
              level: 'WARN',
              eventType: 'LOG',
              message: 'Pinned TOFU host key for remote connection',
              payload: { fingerprint },
            }).catch(() => undefined);
          }
        }
      }
    }
  }

  private summaryFromStats(syncRun: SyncRun): Record<string, unknown> {
    const stats = (syncRun.stats ?? {}) as Partial<SyncRunStats>;
    return {
      downloaded: stats.downloaded ?? 0,
      conflicts: stats.conflicts ?? 0,
      commitHash: stats.commitHash ?? null,
    };
  }

  /** Reconciles a cancel that arrived while the engine was running. */
  private async reconcileCancelled(syncRunId: string, taskRunId: string): Promise<void> {
    const now = new Date();
    await this.prisma.syncRun.updateMany({
      where: {
        id: syncRunId,
        status: { in: ['PENDING', 'RUNNING', 'FAILED', 'COMPLETED'] },
      },
      data: { status: 'CANCELLED', finishedAt: now },
    });
    const cancelled = await transition(this.prisma, taskRunId, 'RUNNING', 'CANCELLED', {
      cancelRequestedAt: now,
    });
    if (cancelled) {
      await appendEvent(this.prisma, taskRunId, {
        eventType: 'STATE',
        message: 'Task cancelled during sync',
      });
    }
  }

  private async cancelTaskLinked(syncRun: SyncRun, taskRunId: string): Promise<void> {
    const now = new Date();
    await this.prisma.syncRun.updateMany({
      where: { id: syncRun.id, status: { in: ['PENDING', 'RUNNING', 'FAILED'] } },
      data: { status: 'CANCELLED', finishedAt: now },
    });
    await this.prisma.taskRun.updateMany({
      where: { id: taskRunId },
      data: { cancelRequestedAt: now },
    });

    const taskRun = await this.prisma.taskRun.findUnique({ where: { id: taskRunId } });
    if (!taskRun || isTerminal(taskRun.executionStatus as TaskStatus)) return;
    const from = taskRun.executionStatus as TaskStatus;
    if (from !== 'PENDING' && from !== 'QUEUED' && from !== 'RUNNING') return;

    const cancelled = await transition(this.prisma, taskRunId, from, 'CANCELLED', {
      cancelRequestedAt: now,
    });
    if (cancelled) {
      await appendEvent(this.prisma, taskRunId, {
        eventType: 'STATE',
        message: 'Task cancelled before sync execution',
      });
    }
  }

  private async isCancelRequested(taskRunId: string): Promise<boolean> {
    if (!this.commandConnection) return false;
    try {
      return (await this.commandConnection.exists(cancelChannel(taskRunId))) === 1;
    } catch (error) {
      this.logger.warn(
        `Could not check cancellation for task run ${taskRunId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }
}
