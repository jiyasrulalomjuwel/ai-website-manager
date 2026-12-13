import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { SchedulerService } from '../src/modules/automations/scheduler.service.js';
import { TaskQueues } from '../src/modules/tasks/task-queues.service.js';

const suffix = Date.now().toString(36);
const createdEmails: string[] = [];
const createdTenantIds: string[] = [];

const PASSWORD = 'correct-horse-battery';

function uniqueEmail(label: string): string {
  const email = `${label}-automations-${suffix}@test.local`;
  createdEmails.push(email);
  return email;
}

interface LoginBody {
  accessToken: string;
  tenants: Array<{ id: string }>;
}

interface ScheduleBody {
  id: string;
  enabled: boolean;
  pausedReason: string | null;
  cronExpression: string | null;
  nextRunAt: string | null;
}

interface RunBody {
  id: string;
  triggerType: string;
  scheduleId: string | null;
  executionStatus: string;
}

describe('automations API and scheduler (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let scheduler: SchedulerService;
  let http: ReturnType<INestApplication['getHttpServer']>;

  const queues = {
    enqueueTask: vi.fn().mockResolvedValue(undefined),
    enqueueSync: vi.fn().mockResolvedValue(undefined),
    removeTaskJob: vi.fn().mockResolvedValue(undefined),
    removeSyncJob: vi.fn().mockResolvedValue(undefined),
    requestCancel: vi.fn().mockResolvedValue(undefined),
    onModuleDestroy: vi.fn().mockResolvedValue(undefined),
  };

  const ownerEmail = uniqueEmail('owner');
  const memberEmail = uniqueEmail('member');
  const strangerEmail = uniqueEmail('stranger');

  let ownerToken = '';
  let memberToken = '';
  let strangerToken = '';
  let tenantId = '';
  let websiteId = '';
  let scheduleId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TaskQueues)
      .useValue(queues)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    scheduler = app.get(SchedulerService);
    http = app.getHttpServer();

    const owner = await request(http)
      .post('/api/v1/auth/register')
      .send({
        name: 'Automation Owner',
        email: ownerEmail,
        password: PASSWORD,
        tenantName: 'Automation Co',
      })
      .expect(201);
    ownerToken = (owner.body as LoginBody).accessToken;
    tenantId = (owner.body as LoginBody).tenants[0]!.id;
    createdTenantIds.push(tenantId);

    const member = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Automation Member', email: memberEmail, password: PASSWORD })
      .expect(201);
    memberToken = (member.body as LoginBody).accessToken;
    createdTenantIds.push((member.body as LoginBody).tenants[0]!.id);

    const stranger = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Stranger', email: strangerEmail, password: PASSWORD })
      .expect(201);
    strangerToken = (stranger.body as LoginBody).accessToken;
    createdTenantIds.push((stranger.body as LoginBody).tenants[0]!.id);

    const website = await request(http)
      .post('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Automation Site', domain: `automations-${suffix}.test` })
      .expect(201);
    websiteId = website.body.id;

    await request(http)
      .patch(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'ACTIVE' })
      .expect(200);

    // Custom tenant role that can manage automations but has no website access.
    const role = await request(http)
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: `automation-manager-${suffix}`,
        permissions: [
          'website.read',
          'automation.read',
          'automation.manage',
          'automation.run',
        ],
      })
      .expect(201);
    await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, roleId: (role.body as { id: string }).id })
      .expect(201);
    const switched = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ tenantId })
      .expect(201);
    memberToken = (switched.body as { accessToken: string }).accessToken;
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
    await app.close();
  });

  it('creates a schedule and computes nextRunAt from the cron expression', async () => {
    const response = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Daily SEO Audit',
        scheduleType: 'DAILY',
        cronExpression: '0 9 * * *',
        timezone: 'Asia/Dhaka',
      })
      .expect(201);

    const body = response.body as ScheduleBody;
    scheduleId = body.id;
    expect(body.enabled).toBe(true);
    expect(body.cronExpression).toBe('0 9 * * *');
    expect(body.nextRunAt).toBeTruthy();
    expect(new Date(body.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it('normalizes whitespace in cron expressions', async () => {
    const response = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Normalized Cron',
        scheduleType: 'CRON',
        cronExpression: '  0   9  *  *  * ',
        timezone: 'UTC',
      })
      .expect(201);
    expect((response.body as ScheduleBody).cronExpression).toBe('0 9 * * *');
  });

  it('rejects invalid cron expressions', async () => {
    await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Bad Cron',
        scheduleType: 'CRON',
        cronExpression: 'not a cron',
      })
      .expect(400);
  });

  it('rejects an invalid timezone', async () => {
    await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Bad Timezone',
        scheduleType: 'CRON',
        cronExpression: '0 9 * * *',
        timezone: 'Mars/Phobos',
      })
      .expect(400);
  });

  it('pauses and resumes a schedule', async () => {
    const paused = await request(http)
      .post(`/api/v1/automations/${scheduleId}/pause`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'maintenance' })
      .expect(201);
    expect((paused.body as ScheduleBody).enabled).toBe(false);
    expect((paused.body as ScheduleBody).pausedReason).toBe('maintenance');

    const resumed = await request(http)
      .post(`/api/v1/automations/${scheduleId}/resume`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect((resumed.body as ScheduleBody).enabled).toBe(true);
    expect((resumed.body as ScheduleBody).pausedReason).toBeNull();
    expect(new Date((resumed.body as ScheduleBody).nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it('runs a schedule immediately with a MANUAL trigger', async () => {
    const response = await request(http)
      .post(`/api/v1/automations/${scheduleId}/run-now`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    const body = response.body as RunBody;
    expect(body.triggerType).toBe('MANUAL');
    expect(body.scheduleId).toBe(scheduleId);
    expect(body.executionStatus).toBe('QUEUED');
    expect(queues.enqueueTask).toHaveBeenCalledWith(
      body.id,
      expect.objectContaining({ maxAttempts: expect.any(Number), baseDelayMs: expect.any(Number) }),
    );
  });

  it('dispatches a due schedule exactly once and advances nextRunAt', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Dispatch Me',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const dispatchScheduleId = (created.body as ScheduleBody).id;
    const due = new Date(Date.now() - 60_000);
    await prisma.automationSchedule.update({
      where: { id: dispatchScheduleId },
      data: { nextRunAt: due },
    });

    const report = await scheduler.dispatchDue();
    expect(report.created.length).toBeGreaterThanOrEqual(1);

    const runs = await prisma.taskRun.findMany({ where: { scheduleId: dispatchScheduleId } });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.scheduledFor?.getTime()).toBe(due.getTime());
    expect(runs[0]!.triggerType).toBe('SCHEDULE');
    expect(queues.enqueueTask).toHaveBeenCalledWith(
      runs[0]!.id,
      expect.objectContaining({ maxAttempts: expect.any(Number), baseDelayMs: expect.any(Number) }),
    );

    const advanced = await prisma.automationSchedule.findUniqueOrThrow({
      where: { id: dispatchScheduleId },
    });
    expect(advanced.nextRunAt!.getTime()).toBeGreaterThan(Date.now());

    // Second tick must not create another run for the same schedule.
    await scheduler.dispatchDue();
    expect(await prisma.taskRun.count({ where: { scheduleId: dispatchScheduleId } })).toBe(1);
  });

  it('protects against a duplicate (scheduleId, scheduledFor) run', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Duplicate Guard',
        scheduleType: 'CRON',
        cronExpression: '*/10 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const duplicateScheduleId = (created.body as ScheduleBody).id;
    const due = new Date(Date.now() - 60_000);
    await prisma.automationSchedule.update({
      where: { id: duplicateScheduleId },
      data: { nextRunAt: due },
    });
    await prisma.taskRun.create({
      data: {
        tenantId,
        websiteId,
        scheduleId: duplicateScheduleId,
        taskType: 'CUSTOM',
        triggerType: 'SCHEDULE',
        executionStatus: 'SUCCEEDED',
        idempotencyKey: `duplicate-${suffix}-${duplicateScheduleId}`,
        scheduledFor: due,
        inputSnapshot: { instruction: 'already ran' },
      },
    });

    await scheduler.dispatchDue();

    expect(await prisma.taskRun.count({ where: { scheduleId: duplicateScheduleId } })).toBe(1);
    const advanced = await prisma.automationSchedule.findUniqueOrThrow({
      where: { id: duplicateScheduleId },
    });
    expect(advanced.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('validates template capabilities and sync connections for schedules', async () => {
    const templates = await request(http)
      .get('/api/v1/task-templates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const bySlug = (slug: string) =>
      (templates.body as Array<{ id: string; slug: string }>).find(
        (template) => template.slug === slug,
      )!;

    await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Sync Without Connection',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        taskTemplateId: bySlug('sync-remote').id,
      })
      .expect(409);

    await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Unsupported Capability',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        taskTemplateId: bySlug('price-monitor').id,
      })
      .expect(400);
  });

  it('does not dispatch a paused schedule', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Paused Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const pausedId = (created.body as ScheduleBody).id;
    await request(http)
      .post(`/api/v1/automations/${pausedId}/pause`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'hold' })
      .expect(201);
    await prisma.automationSchedule.update({
      where: { id: pausedId },
      data: { nextRunAt: new Date(Date.now() - 60_000) },
    });

    await scheduler.dispatchDue();

    expect(await prisma.taskRun.count({ where: { scheduleId: pausedId } })).toBe(0);
  });

  it('auto-pauses schedules when the website is not active', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Inactive Website Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const inactiveId = (created.body as ScheduleBody).id;
    await prisma.website.update({ where: { id: websiteId }, data: { status: 'PAUSED' } });
    await prisma.automationSchedule.update({
      where: { id: inactiveId },
      data: { nextRunAt: new Date(Date.now() - 60_000) },
    });

    await scheduler.dispatchDue();

    const paused = await prisma.automationSchedule.findUniqueOrThrow({
      where: { id: inactiveId },
    });
    expect(paused.enabled).toBe(false);
    expect(paused.pausedReason).toBe('Website is not active');
    expect(await prisma.taskRun.count({ where: { scheduleId: inactiveId } })).toBe(0);

    await prisma.website.update({ where: { id: websiteId }, data: { status: 'ACTIVE' } });
  });

  it('skips a misfired occurrence and records a MISFIRE event', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Misfire Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const misfireId = (created.body as ScheduleBody).id;
    await prisma.automationSchedule.update({
      where: { id: misfireId },
      data: { nextRunAt: new Date(Date.now() - 10 * 60_000) },
    });

    const report = await scheduler.dispatchDue();

    expect(report.misfired).toBeGreaterThanOrEqual(1);
    const runs = await prisma.taskRun.findMany({ where: { scheduleId: misfireId } });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.executionStatus).toBe('REJECTED');
    expect((runs[0]!.error as { code: string }).code).toBe('MISFIRE');
    expect(queues.enqueueTask).not.toHaveBeenCalledWith(runs[0]!.id, expect.anything());
    const event = await prisma.taskRunEvent.findFirst({
      where: { taskRunId: runs[0]!.id },
    });
    expect(event?.message).toContain('Misfire');
    const advanced = await prisma.automationSchedule.findUniqueOrThrow({
      where: { id: misfireId },
    });
    expect(advanced.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('creates exactly one run under two concurrent dispatch calls', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Concurrent Dispatch',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const concurrentId = (created.body as ScheduleBody).id;
    await prisma.automationSchedule.update({
      where: { id: concurrentId },
      data: { nextRunAt: new Date(Date.now() - 60_000) },
    });

    await Promise.all([scheduler.dispatchDue(), scheduler.dispatchDue()]);

    expect(await prisma.taskRun.count({ where: { scheduleId: concurrentId } })).toBe(1);
  });

  it('validates template capabilities on schedule update', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Updatable Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      })
      .expect(201);
    const updatableId = (created.body as ScheduleBody).id;
    const templates = await request(http)
      .get('/api/v1/task-templates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const bySlug = (slug: string) =>
      (templates.body as Array<{ id: string; slug: string }>).find(
        (template) => template.slug === slug,
      )!;

    await request(http)
      .patch(`/api/v1/automations/${updatableId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ taskTemplateId: bySlug('price-monitor').id })
      .expect(400);
    await request(http)
      .patch(`/api/v1/automations/${updatableId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ taskTemplateId: bySlug('sync-remote').id })
      .expect(409);
  });

  it('derives queue retry options from the schedule retry policy', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'Retry Policy Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
        retryPolicy: { maxAttempts: 5, baseDelayMs: 1_000, maxDelayMs: 60_000 },
      })
      .expect(201);
    const retryScheduleId = (created.body as ScheduleBody).id;

    const run = await request(http)
      .post(`/api/v1/automations/${retryScheduleId}/run-now`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    expect(queues.enqueueTask).toHaveBeenLastCalledWith(
      (run.body as RunBody).id,
      expect.objectContaining({ maxAttempts: 5, baseDelayMs: 1_000 }),
    );
  });

  it('rejects a past one-time runAt on update and resume', async () => {
    const created = await request(http)
      .post('/api/v1/automations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        websiteId,
        name: 'One Time Schedule',
        scheduleType: 'ONE_TIME',
        runAt: new Date(Date.now() + 60_000).toISOString(),
      })
      .expect(201);
    const oneTimeId = (created.body as ScheduleBody).id;

    await request(http)
      .patch(`/api/v1/automations/${oneTimeId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ runAt: new Date(Date.now() - 60_000).toISOString() })
      .expect(400);

    await prisma.automationSchedule.update({
      where: { id: oneTimeId },
      data: {
        enabled: false,
        runAt: new Date(Date.now() - 60_000),
        nextRunAt: null,
      },
    });
    await request(http)
      .post(`/api/v1/automations/${oneTimeId}/resume`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('does not let blocked schedules starve the dispatch batch', async () => {
    const blocked = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        prisma.automationSchedule.create({
          data: {
            tenantId,
            websiteId,
            name: `Blocked ${index}`,
            scheduleType: 'CRON',
            cronExpression: '*/5 * * * *',
            timezone: 'UTC',
            nextRunAt: new Date(Date.now() - (index + 2) * 60_000),
          },
        }),
      ),
    );
    await prisma.taskRun.createMany({
      data: blocked.map((schedule, index) => ({
        tenantId,
        websiteId,
        scheduleId: schedule.id,
        taskType: 'CUSTOM',
        triggerType: 'SCHEDULE',
        executionStatus: 'RUNNING',
        idempotencyKey: `blocked-${suffix}-${index}`,
        inputSnapshot: { source: 'starvation-test' },
      })),
    });
    const free = await prisma.automationSchedule.create({
      data: {
        tenantId,
        websiteId,
        name: 'Not Blocked',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
        nextRunAt: new Date(Date.now() - 30_000),
      },
    });

    const report = await scheduler.dispatchDue();

    const freeRuns = await prisma.taskRun.findMany({ where: { scheduleId: free.id } });
    expect(freeRuns).toHaveLength(1);
    expect(report.created).toContain(freeRuns[0]!.id);
  });

  it('enforces website access for tenant members on tenant-level automation routes', async () => {
    const member = { Authorization: `Bearer ${memberToken}` };

    await request(http).get(`/api/v1/automations/${scheduleId}`).set(member).expect(404);
    await request(http)
      .post(`/api/v1/automations/${scheduleId}/run-now`)
      .set(member)
      .expect(404);
    await request(http)
      .patch(`/api/v1/automations/${scheduleId}`)
      .set(member)
      .send({ name: 'Hijacked' })
      .expect(404);
    await request(http)
      .post(`/api/v1/automations/${scheduleId}/pause`)
      .set(member)
      .send({})
      .expect(404);
    await request(http)
      .post('/api/v1/automations')
      .set(member)
      .send({
        websiteId,
        name: 'No Access Schedule',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
      })
      .expect(404);
    await request(http).get(`/api/v1/automations?websiteId=${websiteId}`).set(member).expect(404);
  });

  it('lists through the website-scoped route and enforces website access', async () => {
    const list = await request(http)
      .get(`/api/v1/websites/${websiteId}/automations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);

    await request(http)
      .get(`/api/v1/websites/${websiteId}/automations`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
  });

  it('returns 404 across tenants for schedule ids', async () => {
    await request(http)
      .get(`/api/v1/automations/${scheduleId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
  });

  it('rejects run-now after the website is archived', async () => {
    await request(http)
      .delete(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await request(http)
      .post(`/api/v1/automations/${scheduleId}/run-now`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});
