import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { TaskEventsService } from '../src/modules/tasks/task-events.service.js';
import { TaskQueues } from '../src/modules/tasks/task-queues.service.js';
import { TasksService } from '../src/modules/tasks/tasks.service.js';

const suffix = Date.now().toString(36);
const createdEmails: string[] = [];
const createdTenantIds: string[] = [];

const PASSWORD = 'correct-horse-battery';

function uniqueEmail(label: string): string {
  const email = `${label}-tasks-${suffix}@test.local`;
  createdEmails.push(email);
  return email;
}

interface LoginBody {
  accessToken: string;
  tenants: Array<{ id: string }>;
}

interface TaskRunBody {
  id: string;
  executionStatus: string;
  triggerType: string;
  parentRunId: string | null;
  normalizedSpec: { taskType: string; requiresConnection: boolean; writeAccess: boolean };
}

describe('tasks API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let events: TaskEventsService;
  let tasks: TasksService;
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
  let ownerTenantId = '';
  let websiteId = '';
  let runId = '';

  function createRun(
    overrides: {
      executionStatus?: 'PENDING' | 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
      createdAt?: Date;
      taskType?: 'CUSTOM' | 'SYNC';
    } = {},
  ) {
    return prisma.taskRun.create({
      data: {
        tenantId: ownerTenantId,
        websiteId,
        taskType: overrides.taskType ?? 'CUSTOM',
        triggerType: 'MANUAL',
        executionStatus: overrides.executionStatus ?? 'PENDING',
        idempotencyKey: `test-${randomUUID()}`,
        inputSnapshot: { source: 'test' },
        ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
      },
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TaskQueues)
      .useValue(queues)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    events = app.get(TaskEventsService);
    tasks = app.get(TasksService);
    http = app.getHttpServer();

    const owner = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Task Owner', email: ownerEmail, password: PASSWORD, tenantName: 'Task Co' })
      .expect(201);
    ownerToken = (owner.body as LoginBody).accessToken;
    ownerTenantId = (owner.body as LoginBody).tenants[0]!.id;
    createdTenantIds.push(ownerTenantId);

    const member = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Task Member', email: memberEmail, password: PASSWORD })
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
      .send({ name: 'Task Site', domain: `tasks-${suffix}.test`, websiteType: 'GENERAL' })
      .expect(201);
    websiteId = website.body.id;

    // Tenant member with task permissions but no website membership.
    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const memberRole = (roles.body.roles as Array<{ id: string; name: string }>).find(
      (role) => role.name === 'member',
    )!;
    await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, roleId: memberRole.id })
      .expect(201);
    const switched = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ tenantId: ownerTenantId })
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

  it('seeds built-in task templates', async () => {
    const response = await request(http)
      .get('/api/v1/task-templates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const slugs = (response.body as Array<{ slug: string }>).map((template) => template.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        'sync-remote',
        'seo-audit',
        'ui-audit',
        'analytics-report',
        'price-monitor',
        'custom-task',
      ]),
    );
    const sync = (response.body as Array<{ slug: string; requiredCapabilities: string[] }>).find(
      (template) => template.slug === 'sync-remote',
    );
    expect(sync?.requiredCapabilities).toContain('supportsSourceSync');
  });

  it('creates a manual task, stores the exact instruction and queues it', async () => {
    const instruction = '  Please audit <title> tags & fix:\n\tH1 = "Hello"  ';
    const response = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction })
      .expect(201);

    const body = response.body as TaskRunBody;
    runId = body.id;
    expect(body.executionStatus).toBe('QUEUED');
    expect(body.normalizedSpec).toMatchObject({
      taskType: 'CUSTOM',
      requiresConnection: false,
      writeAccess: false,
    });
    expect(queues.enqueueTask).toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ maxAttempts: expect.any(Number), baseDelayMs: expect.any(Number) }),
    );

    const stored = await prisma.taskRun.findUniqueOrThrow({ where: { id: runId } });
    expect((stored.inputSnapshot as { instruction: string }).instruction).toBe(instruction);
  });

  it('honours the Idempotency-Key header', async () => {
    const key = `idem-${suffix}`;
    const first = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', key)
      .send({ websiteId, instruction: 'idempotent task' })
      .expect(201);
    const second = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', key)
      .send({ websiteId, instruction: 'idempotent task' })
      .expect(201);

    expect((second.body as TaskRunBody).id).toBe((first.body as TaskRunBody).id);
    expect(queues.enqueueTask).toHaveBeenCalledTimes(1);

    // Replaying the key with a different payload is rejected.
    await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', key)
      .send({ websiteId, instruction: 'different task' })
      .expect(409);
  });

  it('rejects a sync task when the website has no remote connection', async () => {
    const templates = await request(http)
      .get('/api/v1/task-templates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const syncTemplate = (templates.body as Array<{ id: string; slug: string }>).find(
      (template) => template.slug === 'sync-remote',
    )!;

    await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction: 'sync now', taskTemplateId: syncTemplate.id })
      .expect(409);
  });

  it('lists, reads, pages events and lists artifacts', async () => {
    const list = await request(http)
      .get(`/api/v1/tasks?websiteId=${websiteId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    expect(
      (list.body.items as TaskRunBody[]).some((run) => run.id === runId),
    ).toBe(true);

    const single = await request(http)
      .get(`/api/v1/tasks/${runId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((single.body as TaskRunBody).id).toBe(runId);

    await events.append(runId, { eventType: 'STEP', message: 'first step' });
    await events.append(runId, { eventType: 'STEP', message: 'second step' });

    const all = await request(http)
      .get(`/api/v1/tasks/${runId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const seqs = (all.body as Array<{ seq: number }>).map((event) => event.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(all.body).toHaveLength(3);

    const cursor = seqs[1]!;
    const after = await request(http)
      .get(`/api/v1/tasks/${runId}/events?afterSeq=${cursor}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((after.body as Array<{ seq: number }>).every((event) => event.seq > cursor)).toBe(true);
    expect(after.body).toHaveLength(1);

    const capped = await request(http)
      .get(`/api/v1/tasks/${runId}/events?pageSize=2`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(capped.body).toHaveLength(2);

    await prisma.taskArtifact.create({
      data: {
        taskRunId: runId,
        kind: 'REPORT_JSON',
        path: 'reports/run.json',
        mime: 'application/json',
        sizeBytes: 123n,
      },
    });
    const artifacts = await request(http)
      .get(`/api/v1/tasks/${runId}/artifacts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(artifacts.body).toHaveLength(1);
    expect((artifacts.body as Array<{ sizeBytes: number }>)[0]!.sizeBytes).toBe(123);
  });

  it('cancels a queued run and removes its queue job', async () => {
    const response = await request(http)
      .post(`/api/v1/tasks/${runId}/cancel`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    expect((response.body as TaskRunBody).executionStatus).toBe('CANCELLED');
    expect(queues.removeTaskJob).toHaveBeenCalledWith(runId);

    const cancelled = await request(http)
      .get(`/api/v1/tasks?websiteId=${websiteId}&status=CANCELLED`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((cancelled.body.items as TaskRunBody[]).some((run) => run.id === runId)).toBe(true);
  });

  it('retries a failed run into a new run with parent lineage', async () => {
    const failed = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction: 'fail me' })
      .expect(201);
    const failedId = (failed.body as TaskRunBody).id;

    await prisma.taskRun.update({
      where: { id: failedId },
      data: {
        executionStatus: 'FAILED',
        error: { code: 'TASK_FAILED', message: 'boom' },
        completedAt: new Date(),
      },
    });

    const retried = await request(http)
      .post(`/api/v1/tasks/${failedId}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    const retriedBody = retried.body as TaskRunBody;

    expect(retriedBody.id).not.toBe(failedId);
    expect(retriedBody.parentRunId).toBe(failedId);
    expect(retriedBody.triggerType).toBe('RETRY');
    expect(retriedBody.executionStatus).toBe('QUEUED');
    expect(queues.enqueueTask).toHaveBeenCalledWith(
      retriedBody.id,
      expect.objectContaining({ maxAttempts: expect.any(Number), baseDelayMs: expect.any(Number) }),
    );

    const lineage = await prisma.taskRun.findUniqueOrThrow({ where: { id: retriedBody.id } });
    expect(lineage.attempt).toBe(1);
  });

  it('enforces website access for tenant members without a website membership', async () => {
    const member = { Authorization: `Bearer ${memberToken}` };

    await request(http).get(`/api/v1/tasks/${runId}`).set(member).expect(404);
    await request(http).get(`/api/v1/tasks/${runId}/events`).set(member).expect(404);
    await request(http).get(`/api/v1/tasks/${runId}/artifacts`).set(member).expect(404);
    await request(http).post(`/api/v1/tasks/${runId}/cancel`).set(member).expect(404);
    await request(http)
      .post('/api/v1/tasks')
      .set(member)
      .send({ websiteId, instruction: 'not my website' })
      .expect(404);
    await request(http).get(`/api/v1/tasks?websiteId=${websiteId}`).set(member).expect(404);

    const list = await request(http).get('/api/v1/tasks').set(member).expect(200);
    expect((list.body.items as TaskRunBody[]).some((run) => run.id === runId)).toBe(false);
  });

  it('marks a run FAILED without events when enqueueing fails, then recovers', async () => {
    queues.enqueueTask.mockRejectedValueOnce(new Error('redis down'));

    const response = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction: 'enqueue failure' })
      .expect(201);

    const body = response.body as TaskRunBody & { error: { code: string } };
    expect(body.executionStatus).toBe('FAILED');
    expect(body.error.code).toBe('QUEUE_ERROR');
    expect(await prisma.taskRunEvent.count({ where: { taskRunId: body.id } })).toBe(0);

    const recovered = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction: 'works now' })
      .expect(201);
    expect((recovered.body as TaskRunBody).executionStatus).toBe('QUEUED');
  });

  it('does not overwrite a RUNNING run when enqueue fails late', async () => {
    queues.enqueueTask.mockImplementationOnce(async (taskRunId: string) => {
      await prisma.taskRun.update({
        where: { id: taskRunId },
        data: { executionStatus: 'RUNNING' },
      });
      throw new Error('redis down after ack');
    });

    const response = await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ websiteId, instruction: 'raced with worker' })
      .expect(201);

    expect((response.body as TaskRunBody).executionStatus).toBe('RUNNING');
    const stored = await prisma.taskRun.findUniqueOrThrow({
      where: { id: (response.body as TaskRunBody).id },
    });
    expect(stored.executionStatus).toBe('RUNNING');
    expect(stored.error).toBeNull();
  });

  it('reconciles stale PENDING runs and fails abandoned ones via the watchdog', async () => {
    const stale = await createRun({
      executionStatus: 'PENDING',
      createdAt: new Date(Date.now() - 3 * 60_000),
    });
    const abandoned = await createRun({
      executionStatus: 'PENDING',
      createdAt: new Date(Date.now() - 20 * 60_000),
    });

    const result = await tasks.reconcilePendingRuns();

    expect(result.requeued).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(
      (await prisma.taskRun.findUniqueOrThrow({ where: { id: stale.id } })).executionStatus,
    ).toBe('QUEUED');
    expect(
      (await prisma.taskRun.findUniqueOrThrow({ where: { id: abandoned.id } })).executionStatus,
    ).toBe('FAILED');
    expect(queues.enqueueTask).toHaveBeenCalledWith(stale.id, expect.anything());
  });

  it('requests cancellation for a RUNNING run', async () => {
    const running = await createRun({ executionStatus: 'RUNNING' });

    const response = await request(http)
      .post(`/api/v1/tasks/${running.id}/cancel`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    expect((response.body as TaskRunBody).executionStatus).toBe('RUNNING');
    const stored = await prisma.taskRun.findUniqueOrThrow({ where: { id: running.id } });
    expect(stored.cancelRequestedAt).toBeTruthy();
    expect(queues.requestCancel).toHaveBeenCalledWith(running.id);
  });

  it('rejects retry for a terminal succeeded run', async () => {
    const succeeded = await createRun({ executionStatus: 'SUCCEEDED' });

    await request(http)
      .post(`/api/v1/tasks/${succeeded.id}/retry`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);
  });

  it('returns 404 across tenants', async () => {
    await request(http)
      .get(`/api/v1/tasks/${runId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);

    await request(http)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ websiteId, instruction: 'hijack' })
      .expect(404);
  });

  it('requires website access on the website-scoped task list', async () => {
    await request(http)
      .get(`/api/v1/websites/${websiteId}/tasks`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);

    const allowed = await request(http)
      .get(`/api/v1/websites/${websiteId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(allowed.body.total).toBeGreaterThanOrEqual(1);
  });
});
