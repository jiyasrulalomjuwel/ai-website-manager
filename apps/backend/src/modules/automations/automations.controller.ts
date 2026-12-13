import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import type { Tenant, User } from '@aiwm/database';
import {
  RequirePermissions,
  RequireWebsiteAccess,
} from '../../common/decorators/metadata.decorators.js';
import {
  CurrentRole,
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { accessActor } from '../websites/websites.service.js';
import { AutomationsService } from './automations.service.js';
import {
  createAutomationSchema,
  createWebsiteAutomationSchema,
  listAutomationsQuerySchema,
  pauseAutomationSchema,
  updateAutomationSchema,
  type CreateAutomationInput,
  type CreateWebsiteAutomationInput,
  type ListAutomationsQuery,
  type PauseAutomationInput,
  type UpdateAutomationInput,
} from './automations.schemas.js';

@Controller('automations')
export class AutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get()
  @RequirePermissions('automation.read')
  list(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Query(new ZodValidationPipe(listAutomationsQuerySchema)) query: ListAutomationsQuery,
  ) {
    return this.automations.list(tenant.id, query, accessActor(user.id, role));
  }

  @Post()
  @RequirePermissions('automation.manage')
  create(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Body(new ZodValidationPipe(createAutomationSchema)) input: CreateAutomationInput,
  ) {
    return this.automations.create(tenant.id, user.id, accessActor(user.id, role), input);
  }

  @Get(':id')
  @RequirePermissions('automation.read')
  get(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
  ) {
    return this.automations.get(tenant.id, scheduleId, accessActor(user.id, role));
  }

  @Patch(':id')
  @RequirePermissions('automation.manage')
  update(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
    @Body(new ZodValidationPipe(updateAutomationSchema)) input: UpdateAutomationInput,
  ) {
    return this.automations.update(tenant.id, scheduleId, accessActor(user.id, role), input);
  }

  @Delete(':id')
  @RequirePermissions('automation.manage')
  remove(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
  ) {
    return this.automations.remove(tenant.id, scheduleId, accessActor(user.id, role));
  }

  @Post(':id/run-now')
  @RequirePermissions('automation.run')
  runNow(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
  ) {
    return this.automations.runNow(tenant.id, scheduleId, accessActor(user.id, role));
  }

  @Post(':id/pause')
  @RequirePermissions('automation.manage')
  pause(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
    @Body(new ZodValidationPipe(pauseAutomationSchema)) input: PauseAutomationInput,
  ) {
    return this.automations.pause(tenant.id, scheduleId, accessActor(user.id, role), input.reason);
  }

  @Post(':id/resume')
  @RequirePermissions('automation.manage')
  resume(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') scheduleId: string,
  ) {
    return this.automations.resume(tenant.id, scheduleId, accessActor(user.id, role));
  }
}

@Controller('websites/:websiteId/automations')
@RequireWebsiteAccess('websiteId')
export class WebsiteAutomationsController {
  constructor(private readonly automations: AutomationsService) {}

  @Get()
  @RequirePermissions('automation.read')
  list(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('websiteId') websiteId: string,
    @Query(new ZodValidationPipe(listAutomationsQuerySchema)) query: ListAutomationsQuery,
  ) {
    return this.automations.list(
      tenant.id,
      { ...query, websiteId },
      accessActor(user.id, role),
    );
  }

  @Post()
  @RequirePermissions('automation.manage')
  create(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('websiteId') websiteId: string,
    @Body(new ZodValidationPipe(createWebsiteAutomationSchema))
    input: CreateWebsiteAutomationInput,
  ) {
    return this.automations.create(tenant.id, user.id, accessActor(user.id, role), {
      ...input,
      websiteId,
    });
  }
}
