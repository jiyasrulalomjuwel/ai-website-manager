import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma, type TaskRun } from '@aiwm/database';
import { AppError, ErrorCodes, type ScheduleType } from '@aiwm/shared';
import {
  computeNextRun,
  DEFAULT_EXECUTION_POLICY,
  DEFAULT_RETRY_POLICY,
  isValidTimezone,
  type ScheduleTiming,
} from '@aiwm/task-engine';
import { PrismaService } from '../../database/prisma.service.js';
import {
  WebsitesService,
  type WebsiteAccessActor,
  type WebsiteWithRelations,
} from '../websites/websites.service.js';
import { TaskTemplatesService } from '../tasks/task-templates.service.js';
import {
  buildScheduledRunData,
  TasksService,
  type ScheduleWithTemplate,
} from '../tasks/tasks.service.js';
import type {
  CreateAutomationInput,
  ListAutomationsQuery,
  UpdateAutomationInput,
} from './automations.schemas.js';

const CRON_BASED: readonly ScheduleType[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'];

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly websites: WebsitesService,
    private readonly templates: TaskTemplatesService,
    private readonly tasks: TasksService,
  ) {}

  async list(tenantId: string, query: ListAutomationsQuery, actor: WebsiteAccessActor) {
    if (query.websiteId) {
      await this.websites.assertAccess(tenantId, query.websiteId, actor);
    }
    const where: Prisma.AutomationScheduleWhereInput = {
      tenantId,
      ...(query.websiteId ? { websiteId: query.websiteId } : {}),
      ...(actor.isTenantAdmin
        ? {}
        : { website: { members: { some: { userId: actor.userId } } } }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.automationSchedule.findMany({
        where,
        include: { taskTemplate: true },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.automationSchedule.count({ where }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async get(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
  ): Promise<ScheduleWithTemplate> {
    const schedule = await this.prisma.automationSchedule.findFirst({
      where: { id: scheduleId, tenantId },
      include: { taskTemplate: true },
    });
    if (!schedule) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Automation schedule not found', 404);
    }
    await this.websites.assertAccess(tenantId, schedule.websiteId, actor);
    return schedule;
  }

  async create(
    tenantId: string,
    userId: string,
    actor: WebsiteAccessActor,
    input: CreateAutomationInput,
  ): Promise<ScheduleWithTemplate> {
    const website = await this.websites.assertAccess(tenantId, input.websiteId, actor);
    await this.assertTemplateForWebsite(input.taskTemplateId ?? null, website);

    const timezone = input.timezone ?? website.settings?.timezone ?? 'Asia/Dhaka';
    await this.assertTimezone(timezone);

    const cronExpression = this.normalizeCron(input.cronExpression);
    const runAt = input.runAt ?? null;
    this.assertScheduleShape(input.scheduleType, cronExpression, runAt);

    const nextRunAt = await this.computeNextOrThrow({
      scheduleType: input.scheduleType,
      cronExpression,
      runAt,
      timezone,
    });
    if (input.scheduleType === 'ONE_TIME' && !nextRunAt) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'runAt must be in the future for one-time schedules',
        400,
      );
    }

    return this.prisma.automationSchedule.create({
      data: {
        tenantId,
        websiteId: website.id,
        taskTemplateId: input.taskTemplateId ?? null,
        name: input.name,
        scheduleType: input.scheduleType,
        cronExpression,
        runAt,
        timezone,
        customPrompt: input.customPrompt ?? null,
        executionPolicy: (input.executionPolicy ??
          DEFAULT_EXECUTION_POLICY) as Prisma.InputJsonValue,
        retryPolicy: (input.retryPolicy ??
          DEFAULT_RETRY_POLICY) as unknown as Prisma.InputJsonValue,
        enabled: input.enabled ?? true,
        nextRunAt,
        createdBy: userId,
      },
      include: { taskTemplate: true },
    });
  }

  async update(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
    input: UpdateAutomationInput,
  ): Promise<ScheduleWithTemplate> {
    const current = await this.get(tenantId, scheduleId, actor);
    const website = await this.websites.assertAccess(tenantId, current.websiteId, actor);
    const effectiveTemplateId =
      input.taskTemplateId !== undefined ? input.taskTemplateId : current.taskTemplateId;
    await this.assertTemplateForWebsite(effectiveTemplateId, website);

    const scheduleType = input.scheduleType ?? current.scheduleType;
    const timezone = input.timezone ?? current.timezone;
    const cronExpression =
      input.cronExpression !== undefined
        ? this.normalizeCron(input.cronExpression)
        : current.cronExpression;
    const runAt = input.runAt !== undefined ? input.runAt : current.runAt;

    await this.assertTimezone(timezone);
    this.assertScheduleShape(scheduleType, cronExpression, runAt);

    const timingChanged =
      input.scheduleType !== undefined ||
      input.cronExpression !== undefined ||
      input.runAt !== undefined ||
      input.timezone !== undefined;
    const enabling = input.enabled === true && !current.enabled;

    const data: Prisma.AutomationScheduleUncheckedUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.taskTemplateId !== undefined) data.taskTemplateId = input.taskTemplateId;
    if (input.scheduleType !== undefined) data.scheduleType = input.scheduleType;
    if (input.cronExpression !== undefined) data.cronExpression = cronExpression;
    if (input.runAt !== undefined) data.runAt = runAt;
    if (input.timezone !== undefined) data.timezone = timezone;
    if (input.customPrompt !== undefined) data.customPrompt = input.customPrompt;
    if (input.executionPolicy !== undefined) {
      data.executionPolicy = input.executionPolicy as Prisma.InputJsonValue;
    }
    if (input.retryPolicy !== undefined) {
      data.retryPolicy = input.retryPolicy as Prisma.InputJsonValue;
    }
    if (input.enabled !== undefined) {
      data.enabled = input.enabled;
      data.pausedReason = input.enabled ? null : 'Paused by user';
    }
    if (timingChanged || enabling) {
      data.nextRunAt = await this.computeNextOrThrow({
        scheduleType,
        cronExpression,
        runAt,
        timezone,
      });
    }
    if (
      scheduleType === 'ONE_TIME' &&
      runAt &&
      runAt.getTime() <= Date.now() &&
      (input.enabled ?? current.enabled)
    ) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'runAt must be in the future for one-time schedules',
        400,
      );
    }

    return this.prisma.automationSchedule.update({
      where: { id: current.id },
      data,
      include: { taskTemplate: true },
    });
  }

  async remove(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
  ): Promise<{ ok: true }> {
    const schedule = await this.get(tenantId, scheduleId, actor);
    await this.prisma.automationSchedule.delete({ where: { id: schedule.id } });
    return { ok: true };
  }

  async pause(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
    reason?: string,
  ): Promise<ScheduleWithTemplate> {
    await this.get(tenantId, scheduleId, actor);
    return this.prisma.automationSchedule.update({
      where: { id: scheduleId },
      data: { enabled: false, pausedReason: reason?.trim() || 'Paused by user' },
      include: { taskTemplate: true },
    });
  }

  async resume(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
  ): Promise<ScheduleWithTemplate> {
    const schedule = await this.get(tenantId, scheduleId, actor);
    const nextRunAt = await this.computeNextOrThrow({
      scheduleType: schedule.scheduleType,
      cronExpression: schedule.cronExpression,
      runAt: schedule.runAt,
      timezone: schedule.timezone,
    });
    if (schedule.scheduleType === 'ONE_TIME' && !nextRunAt) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'runAt must be in the future for one-time schedules',
        400,
      );
    }
    return this.prisma.automationSchedule.update({
      where: { id: schedule.id },
      data: { enabled: true, pausedReason: null, nextRunAt },
      include: { taskTemplate: true },
    });
  }

  async runNow(
    tenantId: string,
    scheduleId: string,
    actor: WebsiteAccessActor,
  ): Promise<TaskRun> {
    const schedule = await this.get(tenantId, scheduleId, actor);
    // assertAccess also rejects archived websites (deletedAt is set).
    await this.websites.assertAccess(tenantId, schedule.websiteId, actor);
    const run = await this.prisma.taskRun.create({
      data: buildScheduledRunData(schedule, {
        scheduledFor: null,
        triggerType: 'MANUAL',
        idempotencyKey: `run-now-${randomUUID()}`,
      }),
    });
    return this.tasks.enqueueRun(run);
  }

  private async assertTemplateForWebsite(
    templateId: string | null,
    website: WebsiteWithRelations,
  ): Promise<void> {
    if (!templateId) return;
    const template = await this.templates.getById(templateId);
    if (!template) throw new AppError(ErrorCodes.NOT_FOUND, 'Task template not found', 404);
    await this.tasks.assertTemplateForWebsite(template, website);
  }

  private async assertTimezone(timezone: string): Promise<void> {
    if (!(await isValidTimezone(timezone))) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `Invalid timezone: ${timezone}`, 400);
    }
  }

  private assertScheduleShape(
    scheduleType: ScheduleType,
    cronExpression: string | null,
    runAt: Date | null,
  ): void {
    if (CRON_BASED.includes(scheduleType) && !cronExpression) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        `${scheduleType} schedules require a cronExpression`,
        400,
      );
    }
    if (scheduleType === 'ONE_TIME' && !runAt) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, 'ONE_TIME schedules require runAt', 400);
    }
  }

  private async computeNextOrThrow(timing: ScheduleTiming): Promise<Date | null> {
    try {
      return await computeNextRun(timing);
    } catch (error) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        error instanceof Error ? error.message : 'Invalid schedule configuration',
        400,
      );
    }
  }

  private normalizeCron(expression?: string | null): string | null {
    if (!expression) return null;
    const normalized = expression.trim().split(/\s+/).join(' ');
    return normalized || null;
  }
}
