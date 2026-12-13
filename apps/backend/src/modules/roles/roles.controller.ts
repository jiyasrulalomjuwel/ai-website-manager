import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import type { Role, Tenant } from '@aiwm/database';
import { RequirePermissions } from '../../common/decorators/metadata.decorators.js';
import { CurrentPermissions, CurrentTenant } from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { RolesService } from './roles.service.js';
import {
  createRoleSchema,
  updateRoleSchema,
  type CreateRoleInput,
  type UpdateRoleInput,
} from './roles.schemas.js';

@Controller(['roles', 'tenants/current/roles'])
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  async list(@CurrentTenant() tenant: Tenant) {
    return this.roles.list(tenant.id);
  }

  @Post()
  @RequirePermissions('tenant.roles.manage')
  async create(
    @CurrentTenant() tenant: Tenant,
    @CurrentPermissions() permissions: string[],
    @Body(new ZodValidationPipe(createRoleSchema)) input: CreateRoleInput,
  ): Promise<Role> {
    return this.roles.create(tenant.id, permissions, input);
  }

  @Patch(':id')
  @RequirePermissions('tenant.roles.manage')
  async update(
    @CurrentTenant() tenant: Tenant,
    @CurrentPermissions() permissions: string[],
    @Param('id', new ParseUUIDPipe()) roleId: string,
    @Body(new ZodValidationPipe(updateRoleSchema)) input: UpdateRoleInput,
  ): Promise<Role> {
    return this.roles.update(tenant.id, permissions, roleId, input);
  }

  @Delete(':id')
  @RequirePermissions('tenant.roles.manage')
  async remove(
    @CurrentTenant() tenant: Tenant,
    @Param('id', new ParseUUIDPipe()) roleId: string,
  ) {
    await this.roles.remove(tenant.id, roleId);
    return { ok: true };
  }
}
