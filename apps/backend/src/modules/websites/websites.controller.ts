import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { Tenant, User } from '@aiwm/database';
import { RequirePermissions, RequireWebsiteAccess } from '../../common/decorators/metadata.decorators.js';
import {
  CurrentRole,
  CurrentTenant,
  CurrentUser,
  CurrentWebsiteRole,
} from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { WebsitesService } from './websites.service.js';
import {
  addWebsiteMemberSchema,
  createWebsiteSchema,
  listWebsitesQuerySchema,
  updateWebsiteMemberSchema,
  updateWebsiteSchema,
  updateWebsiteSettingsSchema,
  type AddWebsiteMemberInput,
  type CreateWebsiteInput,
  type ListWebsitesQuery,
  type UpdateWebsiteInput,
  type UpdateWebsiteMemberInput,
  type UpdateWebsiteSettingsInput,
} from './websites.schemas.js';

@RequireWebsiteAccess('id')
@Controller('websites')
export class WebsitesController {
  constructor(private readonly websites: WebsitesService) {}

  @Get()
  @RequirePermissions('website.read')
  list(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Query(new ZodValidationPipe(listWebsitesQuerySchema)) query: ListWebsitesQuery,
  ) {
    const isTenantAdmin = role === 'owner' || role === 'admin';
    return this.websites.list(tenant.id, user.id, isTenantAdmin, query);
  }

  @Post()
  @RequirePermissions('website.create')
  create(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(createWebsiteSchema)) input: CreateWebsiteInput,
  ) {
    return this.websites.create(tenant.id, user.id, input);
  }

  @Get(':id')
  @RequirePermissions('website.read')
  get(@CurrentTenant() tenant: Tenant, @Param('id') websiteId: string) {
    return this.websites.get(tenant.id, websiteId);
  }

  @Patch(':id')
  @RequirePermissions('website.update')
  update(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @CurrentWebsiteRole() websiteRole: string,
    @Body(new ZodValidationPipe(updateWebsiteSchema)) input: UpdateWebsiteInput,
  ) {
    return this.websites.update(tenant.id, websiteId, websiteRole, input);
  }

  @Delete(':id')
  @RequirePermissions('website.delete')
  async archive(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @CurrentWebsiteRole() websiteRole: string,
  ) {
    await this.websites.archive(tenant.id, websiteId, websiteRole);
    return { ok: true };
  }

  @Get(':id/settings')
  @RequirePermissions('website.read')
  getSettings(@CurrentTenant() tenant: Tenant, @Param('id') websiteId: string) {
    return this.websites.getSettings(tenant.id, websiteId);
  }

  @Patch(':id/settings')
  @RequirePermissions('website.update')
  updateSettings(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @CurrentWebsiteRole() websiteRole: string,
    @Body(new ZodValidationPipe(updateWebsiteSettingsSchema)) input: UpdateWebsiteSettingsInput,
  ) {
    return this.websites.updateSettings(tenant.id, websiteId, websiteRole, input);
  }

  @Get(':id/members')
  @RequirePermissions('website.read')
  listMembers(@CurrentTenant() tenant: Tenant, @Param('id') websiteId: string) {
    return this.websites.listMembers(tenant.id, websiteId);
  }

  @Post(':id/members')
  @RequirePermissions('website.members.manage')
  addMember(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @CurrentWebsiteRole() websiteRole: string,
    @Body(new ZodValidationPipe(addWebsiteMemberSchema)) input: AddWebsiteMemberInput,
  ) {
    return this.websites.addMember(tenant.id, websiteId, websiteRole, input);
  }

  @Patch(':id/members/:memberId')
  @RequirePermissions('website.members.manage')
  updateMember(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @Param('memberId') memberId: string,
    @CurrentWebsiteRole() websiteRole: string,
    @Body(new ZodValidationPipe(updateWebsiteMemberSchema)) input: UpdateWebsiteMemberInput,
  ) {
    return this.websites.updateMember(tenant.id, websiteId, websiteRole, memberId, input.role);
  }

  @Delete(':id/members/:memberId')
  @RequirePermissions('website.members.manage')
  async removeMember(
    @CurrentTenant() tenant: Tenant,
    @Param('id') websiteId: string,
    @Param('memberId') memberId: string,
    @CurrentWebsiteRole() websiteRole: string,
  ) {
    await this.websites.removeMember(tenant.id, websiteId, websiteRole, memberId);
    return { ok: true };
  }

  @Get(':id/overview')
  @RequirePermissions('website.read')
  overview(@CurrentTenant() tenant: Tenant, @Param('id') websiteId: string) {
    return this.websites.overview(tenant.id, websiteId);
  }
}

/**
 * Restore is kept out of WebsitesController because WebsiteAccessGuard only
 * resolves non-archived websites. This route performs its own authorization:
 * tenant owners/admins, or the archived website's owner.
 */
@Controller('websites')
export class WebsiteRestoreController {
  constructor(private readonly websites: WebsitesService) {}

  @Post(':id/restore')
  restore(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') websiteId: string,
  ) {
    return this.websites.restore(tenant.id, websiteId, user.id, role);
  }
}
