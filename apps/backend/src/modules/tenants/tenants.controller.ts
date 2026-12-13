import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import type { Tenant, User } from '@aiwm/database';
import { RequirePermissions } from '../../common/decorators/metadata.decorators.js';
import {
  CurrentPermissions,
  CurrentRole,
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { TenantsService, type MembershipActor } from './tenants.service.js';
import {
  addMemberSchema,
  createTenantSchema,
  updateMemberSchema,
  updateTenantSchema,
  type AddMemberInput,
  type CreateTenantInput,
  type UpdateMemberInput,
  type UpdateTenantInput,
} from './tenants.schemas.js';

@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  async listMine(@CurrentUser() user: User) {
    return this.tenants.listForUser(user.id);
  }

  @Post()
  async create(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(createTenantSchema)) input: CreateTenantInput,
  ): Promise<Tenant> {
    return this.tenants.createForUser(user.id, input);
  }

  @Get('current')
  current(@CurrentTenant() tenant: Tenant): Tenant {
    return tenant;
  }

  @Patch('current')
  @RequirePermissions('tenant.manage')
  async updateCurrent(
    @CurrentTenant() tenant: Tenant,
    @Body(new ZodValidationPipe(updateTenantSchema)) input: UpdateTenantInput,
  ): Promise<Tenant> {
    return this.tenants.update(tenant.id, input);
  }

  @Get('current/members')
  @RequirePermissions('tenant.members.manage')
  async listMembers(@CurrentTenant() tenant: Tenant) {
    return this.tenants.listMembers(tenant.id);
  }

  @Post('current/members')
  @RequirePermissions('tenant.members.manage')
  async addMember(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @CurrentPermissions() permissions: string[],
    @Body(new ZodValidationPipe(addMemberSchema)) input: AddMemberInput,
  ) {
    return this.tenants.addMember(
      tenant.id,
      actorFrom(user, role, permissions),
      input.email,
      input.roleId,
    );
  }

  @Patch('current/members/:id')
  @RequirePermissions('tenant.members.manage')
  async updateMember(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @CurrentPermissions() permissions: string[],
    @Param('id', new ParseUUIDPipe()) membershipId: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) input: UpdateMemberInput,
  ) {
    return this.tenants.updateMember(
      tenant.id,
      actorFrom(user, role, permissions),
      membershipId,
      input.roleId,
    );
  }

  @Delete('current/members/:id')
  @RequirePermissions('tenant.members.manage')
  async removeMember(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @CurrentPermissions() permissions: string[],
    @Param('id', new ParseUUIDPipe()) membershipId: string,
  ) {
    await this.tenants.removeMember(
      tenant.id,
      actorFrom(user, role, permissions),
      membershipId,
    );
    return { ok: true };
  }
}

function actorFrom(user: User, roleName: string, permissions: string[]): MembershipActor {
  return { userId: user.id, roleName, permissions };
}
