import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RequirePermissions, RequireWebsiteAccess } from '../../common/decorators/metadata.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { CurrentTenant } from '../../common/decorators/param.decorators.js';
import type { Tenant } from '@aiwm/database';
import { SyncService } from './sync.service.js';
import {
  resolveConflictSchema,
  startSyncSchema,
  syncPaginationSchema,
  type ResolveConflictInput,
  type StartSyncInput,
  type SyncPagination,
} from './sync.schemas.js';

@RequireWebsiteAccess('id')
@Controller('websites/:id/sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post()
  @RequirePermissions('sync.run')
  start(
    @Param('id') websiteId: string,
    @CurrentTenant() tenant: Tenant,
    @Body(new ZodValidationPipe(startSyncSchema)) input: StartSyncInput,
  ) {
    return this.sync.start(tenant.id, websiteId, input.mode);
  }

  @Get('runs')
  @RequirePermissions('sync.read')
  listRuns(@Param('id') websiteId: string, @CurrentTenant() tenant: Tenant) {
    return this.sync.listRuns(tenant.id, websiteId);
  }

  @Get('snapshots')
  @RequirePermissions('sync.read')
  listSnapshots(@Param('id') websiteId: string, @CurrentTenant() tenant: Tenant) {
    return this.sync.listSnapshots(tenant.id, websiteId);
  }

  @Get('snapshots/:snapshotId/files')
  @RequirePermissions('sync.read')
  snapshotFiles(
    @Param('id') websiteId: string,
    @Param('snapshotId') snapshotId: string,
    @CurrentTenant() tenant: Tenant,
    @Query(new ZodValidationPipe(syncPaginationSchema)) pagination: SyncPagination,
  ) {
    return this.sync.snapshotFiles(tenant.id, websiteId, snapshotId, pagination);
  }

  @Get('conflicts')
  @RequirePermissions('sync.read')
  conflicts(@Param('id') websiteId: string, @CurrentTenant() tenant: Tenant) {
    return this.sync.listConflicts(tenant.id, websiteId);
  }

  @Post('conflicts/:fileId/resolve')
  @RequirePermissions('sync.run')
  resolveConflict(
    @Param('id') websiteId: string,
    @Param('fileId') fileId: string,
    @CurrentTenant() tenant: Tenant,
    @Body(new ZodValidationPipe(resolveConflictSchema)) input: ResolveConflictInput,
  ) {
    return this.sync.resolveConflict(tenant.id, websiteId, fileId, input.resolution);
  }
}
