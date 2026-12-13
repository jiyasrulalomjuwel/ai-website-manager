import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SyncRun } from '@aiwm/database';
import { AppError, ErrorCodes, type AppConfig } from '@aiwm/shared';
import { APP_CONFIG } from '../../config/config.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { WebsitesService } from '../websites/websites.service.js';
import { assertHostAllowed, PrivateHostBlockedError } from '../connections/host-guard.js';
import { SyncQueue } from './sync.queue.js';
import type { SyncPagination } from './sync.schemas.js';

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly websites: WebsitesService,
    private readonly queue: SyncQueue,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Starts a sync run. `mode` is persisted on the run; the engine currently
   * always diffs against the latest completed snapshot, so an INITIAL run on
   * an existing workspace behaves incrementally (a full re-import would need
   * a `forceFull` option in @aiwm/site-sync).
   */
  async start(
    tenantId: string,
    websiteId: string,
    mode: 'INITIAL' | 'INCREMENTAL',
  ): Promise<SyncRun> {
    await this.websites.get(tenantId, websiteId);

    const leaseToken = await this.queue.acquireWebsiteLease(websiteId);
    if (!leaseToken) {
      throw new AppError(
        ErrorCodes.WEBSITE_BUSY,
        'Another synchronization or workspace operation is running for this website',
        409,
      );
    }

    try {
      const connection = await this.prisma.websiteConnection.findUnique({ where: { websiteId } });
      if (!connection) {
        throw new AppError(
          ErrorCodes.CONFLICT,
          'Configure and verify a remote connection before syncing',
          409,
        );
      }
      if (connection.connectionStatus !== 'OK' && !connection.hostKeyFingerprint) {
        throw new AppError(
          ErrorCodes.CONNECTION_FAILED,
          'Remote connection is not verified; test it before syncing',
          409,
        );
      }
      try {
        await assertHostAllowed(
          connection.hostname,
          connection.port,
          this.config.ALLOW_PRIVATE_WEBSITE_HOSTS,
          this.logger,
        );
      } catch (error) {
        if (error instanceof PrivateHostBlockedError) {
          throw new AppError(ErrorCodes.VALIDATION_FAILED, error.message, 400);
        }
        throw error;
      }

      const active = await this.prisma.syncRun.findFirst({
        where: { websiteId, status: { in: ['PENDING', 'RUNNING'] } },
      });
      if (active) {
        throw new AppError(
          ErrorCodes.SYNC_ALREADY_RUNNING,
          'A synchronization is already running for this website',
          409,
        );
      }

      const run = await this.prisma.syncRun.create({
        data: {
          websiteId,
          direction: 'REMOTE_TO_LOCAL',
          mode,
          status: 'PENDING',
        },
      });

      try {
        await this.queue.enqueue(run.id);
      } catch (error) {
        // Never leave an orphan PENDING run behind: it would block every
        // future sync for this website.
        const message = error instanceof Error ? error.message : String(error);
        await this.prisma.syncRun
          .update({
            where: { id: run.id },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              error: { code: 'QUEUE_ERROR', message },
            },
          })
          .catch(() => undefined);
        throw error;
      }
      return run;
    } finally {
      await this.queue.releaseWebsiteLease(websiteId, leaseToken).catch(() => undefined);
    }
  }

  async listRuns(tenantId: string, websiteId: string): Promise<SyncRun[]> {
    await this.websites.get(tenantId, websiteId);
    return this.prisma.syncRun.findMany({
      where: { websiteId },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
  }

  async listSnapshots(tenantId: string, websiteId: string) {
    await this.websites.get(tenantId, websiteId);
    return this.prisma.syncSnapshot.findMany({
      where: { websiteId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  async snapshotFiles(
    tenantId: string,
    websiteId: string,
    snapshotId: string,
    pagination: SyncPagination,
  ) {
    await this.websites.get(tenantId, websiteId);
    const snapshot = await this.prisma.syncSnapshot.findFirst({
      where: { id: snapshotId, websiteId },
    });
    if (!snapshot) throw new AppError(ErrorCodes.NOT_FOUND, 'Snapshot not found', 404);

    const [items, total] = await this.prisma.$transaction([
      this.prisma.syncFileRecord.findMany({
        where: { snapshotId },
        orderBy: { relativePath: 'asc' },
        skip: (pagination.page - 1) * pagination.pageSize,
        take: pagination.pageSize,
      }),
      this.prisma.syncFileRecord.count({ where: { snapshotId } }),
    ]);
    return { items, page: pagination.page, pageSize: pagination.pageSize, total };
  }

  async listConflicts(tenantId: string, websiteId: string) {
    await this.websites.get(tenantId, websiteId);
    const latest = await this.prisma.syncSnapshot.findFirst({
      where: { websiteId, syncStatus: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest) return [];
    return this.prisma.syncFileRecord.findMany({
      where: { snapshotId: latest.id, syncStatus: 'CONFLICT' },
      orderBy: { relativePath: 'asc' },
    });
  }

  async resolveConflict(
    tenantId: string,
    websiteId: string,
    fileRecordId: string,
    resolution: 'KEEP_LOCAL' | 'KEEP_REMOTE',
  ) {
    await this.websites.get(tenantId, websiteId);
    const record = await this.prisma.syncFileRecord.findUnique({
      where: { id: fileRecordId },
      include: { snapshot: true },
    });
    if (!record || record.snapshot.websiteId !== websiteId) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Conflict record not found', 404);
    }
    if (record.syncStatus !== 'CONFLICT') {
      throw new AppError(ErrorCodes.CONFLICT, 'Record is not an unresolved conflict', 409);
    }

    const running = await this.prisma.syncRun.findFirst({
      where: { websiteId, status: { in: ['PENDING', 'RUNNING'] } },
      select: { id: true },
    });
    if (running) {
      throw new AppError(ErrorCodes.CONFLICT, 'Cannot resolve conflicts while a sync is running', 409);
    }
    const latest = await this.prisma.syncSnapshot.findFirst({
      where: { websiteId, syncStatus: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!latest || record.snapshotId !== latest.id) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        'Only conflicts from the latest completed snapshot can be resolved',
        409,
      );
    }

    return this.prisma.syncFileRecord.update({
      where: { id: record.id },
      data: { resolution },
    });
  }
}
