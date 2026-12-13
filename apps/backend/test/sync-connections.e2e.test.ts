import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { SyncQueue } from '../src/modules/sync/sync.queue.js';

const suffix = Date.now().toString(36);
const createdEmails: string[] = [];
const createdTenantIds: string[] = [];

const PASSWORD = 'correct-horse-battery';

function uniqueEmail(label: string): string {
  const email = `${label}-sync-${suffix}@test.local`;
  createdEmails.push(email);
  return email;
}

interface LoginBody {
  accessToken: string;
  tenants: Array<{ id: string }>;
}

describe('remote connections and sync API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<INestApplication['getHttpServer']>;
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const acquireWebsiteLease = vi.fn().mockResolvedValue('lease-token');
  const releaseWebsiteLease = vi.fn().mockResolvedValue(undefined);

  const ownerEmail = uniqueEmail('owner');
  const strangerEmail = uniqueEmail('stranger');

  let ownerToken = '';
  let strangerToken = '';
  let websiteId = '';
  let connectionId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SyncQueue)
      .useValue({ enqueue, acquireWebsiteLease, releaseWebsiteLease, onModuleDestroy: vi.fn() })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    http = app.getHttpServer();

    const owner = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Conn Owner', email: ownerEmail, password: PASSWORD, tenantName: 'Conn Co' })
      .expect(201);
    ownerToken = (owner.body as LoginBody).accessToken;
    createdTenantIds.push((owner.body as LoginBody).tenants[0]!.id);

    const stranger = await request(http)
      .post('/api/v1/auth/register')
      .send({ name: 'Stranger', email: strangerEmail, password: PASSWORD })
      .expect(201);
    strangerToken = (stranger.body as LoginBody).accessToken;
    createdTenantIds.push((stranger.body as LoginBody).tenants[0]!.id);

    const website = await request(http)
      .post('/api/v1/websites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Connected Site', domain: `connected-${suffix}.test` })
      .expect(201);
    websiteId = website.body.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
    await app.close();
  });

  it('rejects a connection to a private network host', async () => {
    const response = await request(http)
      .post(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        protocol: 'SFTP',
        hostname: '127.0.0.1',
        username: 'deploy',
        remoteRootPath: '/var/www/site',
        authMethod: 'PASSWORD',
        password: 'x',
      })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('creates a connection without ever returning credentials', async () => {
    const response = await request(http)
      .post(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        protocol: 'SFTP',
        hostname: 'example.com',
        username: 'deploy',
        remoteRootPath: '/var/www/site',
        authMethod: 'PASSWORD',
        password: 'super-secret-password',
      })
      .expect(201);

    expect(response.body.hasSecret).toBe(true);
    expect(response.body.secretKind).toBe('SFTP_CREDENTIALS');
    expect(JSON.stringify(response.body)).not.toContain('super-secret-password');
    expect(response.body.connectionStatus).toBe('UNTESTED');
    connectionId = response.body.id;

    const stored = await prisma.secret.findFirst({ where: { tenantId: createdTenantIds[0] } });
    expect(stored).toBeTruthy();
    expect(Buffer.from(stored!.ciphertext).toString('utf8')).not.toContain('super-secret-password');
  });

  it('rejects a second connection for the same website', async () => {
    await request(http)
      .post(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        protocol: 'SFTP',
        hostname: 'example.com',
        username: 'deploy',
        remoteRootPath: '/var/www/site',
        authMethod: 'PASSWORD',
        password: 'x',
      })
      .expect(409);
  });

  it('lists and updates the connection', async () => {
    const list = await request(http)
      .get(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body).toHaveLength(1);

    const updated = await request(http)
      .patch(`/api/v1/websites/${websiteId}/connections/${connectionId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ label: 'Production host' })
      .expect(200);
    expect(updated.body.label).toBe('Production host');
  });

  it('hides the connection from another tenant', async () => {
    await request(http)
      .get(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(404);
    await request(http)
      .patch(`/api/v1/websites/${websiteId}/connections/${connectionId}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ label: 'Hijacked' })
      .expect(404);
  });

  it('refuses to start a sync before the connection is verified', async () => {
    const response = await request(http)
      .post(`/api/v1/websites/${websiteId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'INITIAL' })
      .expect(409);
    expect(response.body.error.code).toBe('CONNECTION_FAILED');
  });

  it('rejects a sync start while the website lease is held', async () => {
    releaseWebsiteLease.mockClear();
    acquireWebsiteLease.mockResolvedValueOnce(null);

    const response = await request(http)
      .post(`/api/v1/websites/${websiteId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'INITIAL' })
      .expect(409);
    expect(response.body.error.code).toBe('WEBSITE_BUSY');
    expect(releaseWebsiteLease).not.toHaveBeenCalled();
  });

  it('marks the sync run failed when enqueueing fails', async () => {
    await prisma.websiteConnection.update({
      where: { websiteId },
      data: { connectionStatus: 'OK', hostKeyFingerprint: 'SHA256:test-pin' },
    });
    enqueue.mockRejectedValueOnce(new Error('redis unavailable'));

    await request(http)
      .post(`/api/v1/websites/${websiteId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'INITIAL' })
      .expect(500);

    const run = await prisma.syncRun.findFirst({
      where: { websiteId },
      orderBy: { startedAt: 'desc' },
    });
    expect(run?.status).toBe('FAILED');
    expect((run?.error as { code?: string } | null)?.code).toBe('QUEUE_ERROR');
    await prisma.syncRun.deleteMany({ where: { websiteId, status: 'FAILED' } });
  });

  it('queues a sync run and rejects a duplicate', async () => {
    const run = await request(http)
      .post(`/api/v1/websites/${websiteId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'INITIAL' })
      .expect(201);
    expect(run.body.status).toBe('PENDING');
    expect(enqueue).toHaveBeenCalledWith(run.body.id);

    await request(http)
      .post(`/api/v1/websites/${websiteId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ mode: 'INCREMENTAL' })
      .expect(409);

    const runs = await request(http)
      .get(`/api/v1/websites/${websiteId}/sync/runs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(runs.body).toHaveLength(1);

    const conflicts = await request(http)
      .get(`/api/v1/websites/${websiteId}/sync/conflicts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(conflicts.body).toEqual([]);
  });

  it('keeps the host key pin on credential rotation and clears it on endpoint change', async () => {
    const rotated = await request(http)
      .patch(`/api/v1/websites/${websiteId}/connections/${connectionId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ password: 'rotated-password' })
      .expect(200);
    expect(rotated.body.hostKeyFingerprint).toBe('SHA256:test-pin');

    const moved = await request(http)
      .patch(`/api/v1/websites/${websiteId}/connections/${connectionId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ hostname: 'example.org' })
      .expect(200);
    expect(moved.body.hostKeyFingerprint).toBeNull();
  });

  it('reports the workspace as not initialized and requires a connection after deletion', async () => {
    await request(http)
      .get(`/api/v1/websites/${websiteId}/workspace`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    await request(http)
      .delete(`/api/v1/websites/${websiteId}/connections/${connectionId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const list = await request(http)
      .get(`/api/v1/websites/${websiteId}/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body).toEqual([]);
  });
});
