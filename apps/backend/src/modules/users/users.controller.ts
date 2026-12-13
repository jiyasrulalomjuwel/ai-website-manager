import { Controller, Get } from '@nestjs/common';
import type { Tenant } from '@aiwm/database';
import { RequirePermissions } from '../../common/decorators/metadata.decorators.js';
import { CurrentTenant } from '../../common/decorators/param.decorators.js';
import { TenantsService } from '../tenants/tenants.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  @RequirePermissions('tenant.members.manage')
  async list(@CurrentTenant() tenant: Tenant) {
    return this.tenants.listMembers(tenant.id);
  }
}
