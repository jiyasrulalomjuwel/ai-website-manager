import { Controller, Get, Param, Query } from '@nestjs/common';
import { RequirePermissions, RequireWebsiteAccess } from '../../common/decorators/metadata.decorators.js';
import { CurrentTenant } from '../../common/decorators/param.decorators.js';
import type { Tenant } from '@aiwm/database';
import { WorkspacesService } from './workspaces.service.js';

@RequireWebsiteAccess('id')
@Controller('websites/:id/workspace')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @RequirePermissions('workspace.read')
  get(@Param('id') websiteId: string, @CurrentTenant() tenant: Tenant) {
    return this.workspaces.get(tenant.id, websiteId);
  }

  @Get('git/log')
  @RequirePermissions('workspace.read')
  log(
    @Param('id') websiteId: string,
    @CurrentTenant() tenant: Tenant,
    @Query('limit') limit?: string,
  ) {
    return this.workspaces.gitLog(tenant.id, websiteId, limit ? Number(limit) : 20);
  }

  @Get('git/diff')
  @RequirePermissions('workspace.read')
  diff(
    @Param('id') websiteId: string,
    @CurrentTenant() tenant: Tenant,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.workspaces.gitDiff(tenant.id, websiteId, from, to);
  }
}
