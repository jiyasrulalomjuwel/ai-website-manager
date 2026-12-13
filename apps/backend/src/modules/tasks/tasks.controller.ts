import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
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
import { TaskTemplatesService } from './task-templates.service.js';
import { TasksService } from './tasks.service.js';
import {
  createTaskSchema,
  listTasksQuerySchema,
  taskEventsQuerySchema,
  type CreateTaskInput,
  type ListTasksQuery,
  type TaskEventsQuery,
} from './tasks.schemas.js';

@Controller('task-templates')
export class TaskTemplatesController {
  constructor(private readonly templates: TaskTemplatesService) {}

  @Get()
  @RequirePermissions('task.read')
  list() {
    return this.templates.list();
  }
}

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Post()
  @RequirePermissions('task.create')
  create(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Body(new ZodValidationPipe(createTaskSchema)) input: CreateTaskInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tasks.createManual(
      tenant.id,
      user.id,
      accessActor(user.id, role),
      input,
      idempotencyKey,
    );
  }

  @Get()
  @RequirePermissions('task.read')
  list(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Query(new ZodValidationPipe(listTasksQuerySchema)) query: ListTasksQuery,
  ) {
    return this.tasks.list(tenant.id, query, accessActor(user.id, role));
  }

  @Get(':id')
  @RequirePermissions('task.read')
  get(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') runId: string,
  ) {
    return this.tasks.get(tenant.id, runId, accessActor(user.id, role));
  }

  @Get(':id/events')
  @RequirePermissions('task.read')
  listEvents(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') runId: string,
    @Query(new ZodValidationPipe(taskEventsQuerySchema)) query: TaskEventsQuery,
  ) {
    return this.tasks.listEvents(
      tenant.id,
      runId,
      query.afterSeq,
      query.pageSize,
      accessActor(user.id, role),
    );
  }

  @Get(':id/artifacts')
  @RequirePermissions('task.read')
  listArtifacts(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') runId: string,
  ) {
    return this.tasks.listArtifacts(tenant.id, runId, accessActor(user.id, role));
  }

  @Post(':id/cancel')
  @RequirePermissions('task.cancel')
  cancel(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') runId: string,
  ) {
    return this.tasks.cancel(tenant.id, runId, accessActor(user.id, role));
  }

  @Post(':id/retry')
  @RequirePermissions('task.retry')
  retry(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('id') runId: string,
  ) {
    return this.tasks.retry(tenant.id, runId, accessActor(user.id, role), user.id);
  }
}

@Controller('websites/:websiteId/tasks')
@RequireWebsiteAccess('websiteId')
export class WebsiteTasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermissions('task.read')
  list(
    @CurrentTenant() tenant: Tenant,
    @CurrentUser() user: User,
    @CurrentRole() role: string,
    @Param('websiteId') websiteId: string,
    @Query(new ZodValidationPipe(listTasksQuerySchema)) query: ListTasksQuery,
  ) {
    return this.tasks.list(tenant.id, { ...query, websiteId }, accessActor(user.id, role));
  }
}
