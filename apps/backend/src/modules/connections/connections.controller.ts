import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { RequirePermissions, RequireWebsiteAccess } from '../../common/decorators/metadata.decorators.js';
import { CurrentTenant } from '../../common/decorators/param.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { Tenant } from '@aiwm/database';
import { ConnectionsService } from './connections.service.js';
import {
  createConnectionSchema,
  testConnectionSchema,
  updateConnectionSchema,
  type CreateConnectionInput,
  type TestConnectionInput,
  type UpdateConnectionInput,
} from './connections.schemas.js';

@RequireWebsiteAccess('id')
@Controller('websites/:id/connections')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Get()
  @RequirePermissions('connection.read')
  list(@Param('id') websiteId: string) {
    return this.connections.list(websiteId);
  }

  @Post()
  @RequirePermissions('connection.manage')
  create(
    @Param('id') websiteId: string,
    @CurrentTenant() tenant: Tenant,
    @Body(new ZodValidationPipe(createConnectionSchema)) input: CreateConnectionInput,
  ) {
    return this.connections.create(websiteId, tenant.id, input);
  }

  @Patch(':connectionId')
  @RequirePermissions('connection.manage')
  update(
    @Param('id') websiteId: string,
    @Param('connectionId') connectionId: string,
    @Body(new ZodValidationPipe(updateConnectionSchema)) input: UpdateConnectionInput,
  ) {
    return this.connections.update(websiteId, connectionId, input);
  }

  @Delete(':connectionId')
  @RequirePermissions('connection.manage')
  async remove(@Param('id') websiteId: string, @Param('connectionId') connectionId: string) {
    await this.connections.remove(websiteId, connectionId);
    return { ok: true };
  }

  @Post(':connectionId/test')
  @RequirePermissions('connection.manage')
  test(
    @Param('id') websiteId: string,
    @Param('connectionId') connectionId: string,
    @Body(new ZodValidationPipe(testConnectionSchema)) input: TestConnectionInput,
  ) {
    return this.connections.test(websiteId, connectionId, input);
  }
}
