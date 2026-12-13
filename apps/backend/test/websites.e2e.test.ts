import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { TaskQueues } from '../src/modules/tasks/task-queues.service.js';

const suffix = Date.now().toString(36);
const createdEmails: string[] = [];
const createdTenantIds: string[] = [];

const PASSWORD = 'correct-horse-battery';

function uniqueEmail(label: string): string {
  const email = `${label}-web-${suffix}@test.local`;
  createdEmails.push(email);
  return email;
}

interface LoginBody {
  accessToken: string;
  tenants: Array<{ id: string; role: string }>;
}

describe('website management (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<INestApplication['getHttpServer']>;

  const ownerEmail = uniqueEmail('owner');
  const memberEmail = uniqueEmail('member');
  const strangerEmail = uniqueEmail('stranger');

  let ownerToken = '';
  let ownerTenantId = '';
  let memberToken = '';
  let strangerToken = '';
  let websiteId = '';

  const queues = {
    enqueueTask: vi.fn().mockResolvedValue(undefined),
    enqueueSync: vi.fn().mockResolvedValue(undefined),
    removeTaskJob: vi.fn().mockResolvedValue(undefined),
    removeSyncJob: vi.fn().mockResolvedValue(undefined),
    requestCancel: vi.fn().mockResolvedValue(undefined),
    onModuleDestroy: vi.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TaskQueues)
      .useValue(queues)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    http = app.getHttpServer();

    const owner = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Web Owner', email: ownerEmail, password: PASSWORD, tenantName: 'Web Co' })
      .expect(201);
    ownerToken = (owner.body as LoginBody).accessToken;
    ownerTenantId = (owner.body as LoginBody).tenants[0]!.id;
    createdTenantIds.push(ownerTenantId);

    const member = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Web Member', email: memberEmail, password: PASSWORD })
      .expect(201);
    memberToken = (member.body as LoginBody).accessToken;
    createdTenantIds.push((member.body as LoginBody).tenants[0]!.id);

    const stranger = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Stranger', email: strangerEmail, password: PASSWORD })
      .expect(201);
    strangerToken = (stranger.body as LoginBody).accessToken;
    createdTenantIds.push((stranger.body as LoginBody).tenants[0]!.id);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
    await app.close();
  });

  it('creates a website with defaults, settings and an owner membership', async () => {
    const response = await request(http)
      .post('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Main Site', domain: 'https://Example.com/path', websiteType: 'WORDPRESS' })
      .expect(201);

    expect(response.body.domain).toBe('example.com');
    expect(response.body.status).toBe('DRAFT');
    expect(response.body.settings.timezone).toBe('Asia/Dhaka');
    expect(response.body.settings.automationPolicy).toMatchObject({ maxConcurrentRuns: 1 });
    expect(response.body._count.members).toBe(1);
    websiteId = response.body.id;
  });

  it('rejects a duplicate domain in the same tenant', async () => {
    await request(http)
      .post('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Duplicate', domain: 'example.com' })
      .expect(409);
  });

  it('rejects IPv6 literals as website domains', async () => {
    for (const domain of ['[::]', '[fe80::1]', '[fd00::1]']) {
      await request(http)
        .post('/api/v1/websites')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'IPv6', domain })
        .expect(400);
    }
  });

  it('lists and reads websites', async () => {
    const list = await request(http)
      .get('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(websiteId);

    const single = await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(single.body.name).toBe('Main Site');
  });

  it('updates website fields and settings', async () => {
    const updated = await request(http)
      .patch(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Main Site Renamed', status: 'ACTIVE' })
      .expect(200);
    expect(updated.body.name).toBe('Main Site Renamed');
    expect(updated.body.status).toBe('ACTIVE');

    const settings = await request(http)
      .patch(`/api/v1/websites/${websiteId}/settings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ timezone: 'America/New_York', preferredLanguage: 'bn' })
      .expect(200);
    expect(settings.body.timezone).toBe('America/New_York');

    await request(http)
      .patch(`/api/v1/websites/${websiteId}/settings`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ timezone: 'Mars/Phobos' })
      .expect(400);
  });

  it('returns 404 for a website in another tenant', async () => {
    await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
    await request(http)
      .patch(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ name: 'Hijacked' })
      .expect(404);
  });

  it('scopes non-admin members to websites they are members of', async () => {
    // Add the member to the tenant as viewer, but not to the website yet.
    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const viewerRole = (roles.body.roles as Array<{ id: string; name: string }>).find(
      (role) => role.name === 'viewer',
    )!;

    await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, roleId: viewerRole.id })
      .expect(201);

    const switched = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ tenantId: ownerTenantId })
      .expect(201);
    memberToken = (switched.body as { accessToken: string }).accessToken;

    const list = await request(http)
      .get('/api/v1/websites')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(list.body.total).toBe(0);

    await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(404);

    // Grant website-level access.
    await request(http)
      .post(`/api/v1/websites/${websiteId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: 'VIEWER' })
      .expect(201);

    await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    const afterGrant = await request(http)
      .get('/api/v1/websites')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(afterGrant.body.total).toBe(1);

    // The viewer tenant role has no website.update permission.
    await request(http)
      .patch(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'No permission' })
      .expect(403);
  });

  it('returns the overview payload with capabilities', async () => {
    const response = await request(http)
      .get(`/api/v1/websites/${websiteId}/overview`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(response.body.capabilities.supportsWordPressApi).toBe(true);
    expect(response.body.stats.pendingApprovals).toBe(0);
  });

  it('protects the last website owner', async () => {
    const members = await request(http)
      .get(`/api/v1/websites/${websiteId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ownerMember = (
      members.body as Array<{ id: string; role: string }>
    ).find((member) => member.role === 'OWNER')!;

    await request(http)
      .delete(`/api/v1/websites/${websiteId}/members/${ownerMember.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);
  });

  it('archives a website, cascading schedules and queued runs', async () => {
    const schedule = await prisma.automationSchedule.create({
      data: {
        tenantId: ownerTenantId,
        websiteId,
        name: 'Archive Cascade',
        scheduleType: 'CRON',
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
      },
    });
    const baseRun = {
      tenantId: ownerTenantId,
      websiteId,
      taskType: 'CUSTOM' as const,
      triggerType: 'MANUAL' as const,
      inputSnapshot: { source: 'archive-test' },
    };
    const pending = await prisma.taskRun.create({
      data: {
        ...baseRun,
        executionStatus: 'PENDING',
        idempotencyKey: `archive-pending-${suffix}`,
      },
    });
    const queued = await prisma.taskRun.create({
      data: {
        ...baseRun,
        executionStatus: 'QUEUED',
        idempotencyKey: `archive-queued-${suffix}`,
      },
    });
    const running = await prisma.taskRun.create({
      data: {
        ...baseRun,
        executionStatus: 'RUNNING',
        idempotencyKey: `archive-running-${suffix}`,
      },
    });
    const failed = await prisma.taskRun.create({
      data: {
        ...baseRun,
        executionStatus: 'FAILED',
        idempotencyKey: `archive-failed-${suffix}`,
      },
    });

    await request(http)
      .delete(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    const list = await request(http)
      .get('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.total).toBe(0);

    const archivedSchedule = await prisma.automationSchedule.findUniqueOrThrow({
      where: { id: schedule.id },
    });
    expect(archivedSchedule.enabled).toBe(false);
    expect(archivedSchedule.pausedReason).toBe('Website archived');
    expect(
      (await prisma.taskRun.findUniqueOrThrow({ where: { id: pending.id } })).executionStatus,
    ).toBe('CANCELLED');
    expect(
      (await prisma.taskRun.findUniqueOrThrow({ where: { id: queued.id } })).executionStatus,
    ).toBe('CANCELLED');
    expect(
      (await prisma.taskRun.findUniqueOrThrow({ where: { id: running.id } })).executionStatus,
    ).toBe('RUNNING');
    expect(queues.removeTaskJob).toHaveBeenCalledWith(pending.id);
    expect(queues.removeTaskJob).toHaveBeenCalledWith(queued.id);
    expect(queues.removeTaskJob).not.toHaveBeenCalledWith(running.id);

    // Retrying a failed run of an archived website is rejected.
    await request(http)
      .post(`/api/v1/tasks/${failed.id}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });

  it('hints at the archived domain holder and restores the website', async () => {
    const duplicate = await request(http)
      .post('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Reuse Domain', domain: 'example.com' })
      .expect(409);
    expect(duplicate.body.error.code).toBe('WEBSITE_DOMAIN_EXISTS');
    expect(duplicate.body.error.message).toContain('archived');

    await request(http)
      .post(`/api/v1/websites/${websiteId}/restore`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    const restored = await request(http)
      .get(`/api/v1/websites/${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(restored.body.status).toBe('PAUSED');
    expect(restored.body.deletedAt).toBeNull();

    const list = await request(http)
      .get('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.total).toBe(1);

    // Restore does not re-enable schedules that archiving disabled.
    const schedule = await prisma.automationSchedule.findFirstOrThrow({
      where: { websiteId },
    });
    expect(schedule.enabled).toBe(false);

    // Only archived websites can be restored.
    await request(http)
      .post(`/api/v1/websites/${websiteId}/restore`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);
  });
});
