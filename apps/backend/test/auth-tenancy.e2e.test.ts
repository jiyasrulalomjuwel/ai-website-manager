import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';

type TestAgent = ReturnType<typeof request.agent>;

const suffix = Date.now().toString(36);
const createdEmails: string[] = [];
const createdTenantIds: string[] = [];

function uniqueEmail(label: string): string {
  const email = `${label}-${suffix}@test.local`;
  createdEmails.push(email);
  return email;
}

const PASSWORD = 'correct-horse-battery';

interface AuthBody {
  accessToken: string;
  user: { id: string; email: string };
  tenants: Array<{ id: string; name: string; role: string }>;
}

interface RoleBody {
  id: string;
  name: string;
  permissions: string[];
}

function refreshCookie(agent: TestAgent): string {
  const cookies = agent.jar.getCookies({
    domain: '127.0.0.1',
    path: '/api/v1/auth',
    secure: false,
    script: false,
  });
  const cookie = cookies.find((item: { name: string }) => item.name === 'aiwm_refresh');
  if (!cookie) throw new Error('refresh cookie not found');
  return `aiwm_refresh=${cookie.value}`;
}

describe('auth, tenancy and RBAC (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<INestApplication['getHttpServer']>;

  const ownerEmail = uniqueEmail('owner');
  const viewerEmail = uniqueEmail('viewer');

  let ownerToken = '';
  let ownerTenantId = '';
  let ownerAgent: TestAgent;
  let viewerToken = '';
  let viewerAgent: TestAgent;
  let viewerMembershipId = '';
  let rotatedAwayCookie = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    http = app.getHttpServer();
    ownerAgent = request.agent(http);
    viewerAgent = request.agent(http);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
    await app.close();
  });

  it('registers a user with a tenant and returns tokens', async () => {
    const response = await ownerAgent
      .post('/api/v1/auth/register')
      .send({ name: 'Owner', email: ownerEmail, password: PASSWORD, tenantName: 'Owner Co' })
      .expect(201);

    const body = response.body as AuthBody;
    expect(body.accessToken).toBeTruthy();
    expect(body.user.email).toBe(ownerEmail);
    expect(body.tenants).toHaveLength(1);
    expect(body.tenants[0]?.role).toBe('owner');
    ownerToken = body.accessToken;
    ownerTenantId = body.tenants[0]!.id;
    createdTenantIds.push(ownerTenantId);
  });

  it('returns the current user, tenant and permissions', async () => {
    const response = await request(http)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.user.email).toBe(ownerEmail);
    expect(response.body.tenant.id).toBe(ownerTenantId);
    expect(response.body.permissions).toContain('tenant.manage');
    expect(response.body.tenants).toHaveLength(1);
  });

  it('rejects requests without a token', async () => {
    await request(http).get('/api/v1/auth/me').expect(401);
    await request(http)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer not-a-token')
      .expect(401);
  });

  it('rejects a duplicate registration and a wrong password', async () => {
    await ownerAgent
      .post('/api/v1/auth/register')
      .send({ name: 'Owner', email: ownerEmail, password: PASSWORD })
      .expect(409);

    await ownerAgent
      .post('/api/v1/auth/login')
      .send({ email: ownerEmail, password: 'wrong-password-123' })
      .expect(401);
  });

  it('logs in and rotates the refresh cookie', async () => {
    const login = await ownerAgent
      .post('/api/v1/auth/login')
      .send({ email: ownerEmail, password: PASSWORD })
      .expect(201);
    const loginBody = login.body as AuthBody;
    ownerToken = loginBody.accessToken;
    expect(loginBody.tenants[0]?.id).toBe(ownerTenantId);

    rotatedAwayCookie = refreshCookie(ownerAgent);
    expect(rotatedAwayCookie).toContain('aiwm_refresh=');

    const refreshed = await ownerAgent.post('/api/v1/auth/refresh').expect(201);
    expect((refreshed.body as AuthBody).accessToken).toBeTruthy();

    // Reusing the rotated cookie within the grace window is rejected without killing the family.
    await request(http)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotatedAwayCookie)
      .expect(401);

    const finalRefresh = await ownerAgent.post('/api/v1/auth/refresh').expect(201);
    ownerToken = (finalRefresh.body as AuthBody).accessToken;
  });

  it('lists sessions without refresh secrets and marks the current one', async () => {
    const response = await request(http)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const sessions = response.body as Array<Record<string, unknown>>;
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.some((session) => session.current === true)).toBe(true);
    for (const session of sessions) {
      expect(session.refreshTokenHash).toBeUndefined();
      expect(session.familyId).toBeUndefined();
      expect(Object.keys(session).sort()).toEqual(
        ['createdAt', 'current', 'expiresAt', 'id', 'ip', 'lastUsedAt', 'userAgent'].sort(),
      );
    }
  });

  it('registers a second user and refuses to switch into a tenant they do not belong to', async () => {
    const registration = await viewerAgent
      .post('/api/v1/auth/register')
      .send({ name: 'Viewer', email: viewerEmail, password: PASSWORD, tenantName: 'Viewer Co' })
      .expect(201);
    const viewerBody = registration.body as AuthBody;
    viewerToken = viewerBody.accessToken;
    createdTenantIds.push(viewerBody.tenants[0]!.id);

    const foreign = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ tenantId: ownerTenantId })
      .expect(404);
    expect((foreign.body as { accessToken?: string }).accessToken).toBeUndefined();
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('adds the second user to the first tenant as viewer', async () => {
    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const viewerRole = (roles.body.roles as RoleBody[]).find((role) => role.name === 'viewer');
    expect(viewerRole).toBeTruthy();

    const added = await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, roleId: viewerRole!.id })
      .expect(201);
    viewerMembershipId = (added.body as { id: string }).id;
  });

  it('rejects adding an existing member through the create endpoint', async () => {
    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const adminRole = (roles.body.roles as RoleBody[]).find((role) => role.name === 'admin');
    expect(adminRole).toBeTruthy();

    const response = await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, roleId: adminRole!.id })
      .expect(409);
    expect(response.body.error.code).toBe('MEMBERSHIP_EXISTS');

    // The owner's membership was not silently rewritten.
    const members = await request(http)
      .get('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const viewerMembership = (members.body as Array<{ id: string; role: { name: string } }>).find(
      (membership) => membership.id === viewerMembershipId,
    );
    expect(viewerMembership?.role.name).toBe('viewer');
  });

  it('lets the viewer switch into the tenant but blocks writes', async () => {
    const switched = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ tenantId: ownerTenantId })
      .expect(201);
    viewerToken = (switched.body as { accessToken: string }).accessToken;

    await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    await request(http)
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Sneaky', permissions: ['tenant.manage'] })
      .expect(403);

    await request(http)
      .patch('/api/v1/tenants/current')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Hijacked' })
      .expect(403);
  });

  it('blocks self-escalation, admin granting owner and owner demotion', async () => {
    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const roleList = roles.body.roles as RoleBody[];
    const ownerRole = roleList.find((role) => role.name === 'owner')!;
    const adminRole = roleList.find((role) => role.name === 'admin')!;

    const members = await request(http)
      .get('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const memberList = members.body as Array<{ id: string; role: { name: string }; user: { email: string } }>;
    const ownerMembership = memberList.find((membership) => membership.role.name === 'owner')!;

    // An owner cannot change their own membership; a sole owner gets the last-owner 409.
    const selfDemote = await request(http)
      .patch(`/api/v1/tenants/current/members/${ownerMembership.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleId: adminRole.id })
      .expect(409);
    expect(selfDemote.body.error.code).toBe('CANNOT_REMOVE_LAST_OWNER');

    // Promote the viewer to admin, then check an admin cannot mint owner.
    await request(http)
      .patch(`/api/v1/tenants/current/members/${viewerMembershipId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleId: adminRole.id })
      .expect(200);

    // Self role change is forbidden even for an admin.
    await request(http)
      .patch(`/api/v1/tenants/current/members/${viewerMembershipId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ roleId: ownerRole.id })
      .expect(403);

    // Admin cannot grant the owner role or touch an owner's membership.
    await request(http)
      .patch(`/api/v1/tenants/current/members/${ownerMembership.id}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ roleId: ownerRole.id })
      .expect(403);

    // Admin cannot create a role with permissions they do not hold themselves.
    const sneakyRole = await request(http)
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'AdminPlus', permissions: ['tenant.manage'] })
      .expect(403);
    expect(sneakyRole.body.error.code).toBe('FORBIDDEN');

    // The POST upsert path is gone: adding the existing owner is a 409, not a demotion.
    const upsert = await request(http)
      .post('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: ownerEmail, roleId: adminRole.id })
      .expect(409);
    expect(upsert.body.error.code).toBe('MEMBERSHIP_EXISTS');

    const after = await request(http)
      .get('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ownerAfter = (after.body as Array<{ id: string; role: { name: string } }>).find(
      (membership) => membership.id === ownerMembership.id,
    );
    expect(ownerAfter?.role.name).toBe('owner');
  });

  it('allows the owner to update the tenant and protects the last owner', async () => {
    const updated = await request(http)
      .patch('/api/v1/tenants/current')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Owner Co Renamed' })
      .expect(200);
    expect(updated.body.name).toBe('Owner Co Renamed');

    const members = await request(http)
      .get('/api/v1/tenants/current/members')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ownerMembership = (members.body as Array<{ id: string; role: { name: string } }>).find(
      (membership) => membership.role.name === 'owner',
    );
    expect(ownerMembership).toBeTruthy();

    await request(http)
      .delete(`/api/v1/tenants/current/members/${ownerMembership!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);

    const roles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const adminRole = (roles.body.roles as RoleBody[]).find((role) => role.name === 'admin')!;

    const demoted = await request(http)
      .patch(`/api/v1/tenants/current/members/${ownerMembership!.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleId: adminRole.id })
      .expect(409);
    expect(demoted.body.error.code).toBe('CANNOT_REMOVE_LAST_OWNER');
  });

  it('returns 404 for a resource owned by another tenant', async () => {
    const ownerRoles = await request(http)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ownerCustomRole = (ownerRoles.body.roles as Array<{ id: string; name: string }>).find(
      (role) => role.name === 'admin',
    );

    // Switch the viewer back to their own tenant, then try to touch the owner's tenant role.
    const ownTenantId = (
      await request(http)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${viewerToken}`)
        .expect(200)
    ).body.tenants.find((tenant: { id: string }) => tenant.id !== ownerTenantId)?.id;

    const switched = await request(http)
      .post('/api/v1/auth/switch-tenant')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ tenantId: ownTenantId })
      .expect(201);
    viewerToken = (switched.body as { accessToken: string }).accessToken;

    await request(http)
      .patch(`/api/v1/roles/${ownerCustomRole!.id}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Hacked' })
      .expect(404);
  });

  it('rejects malformed UUID params with 400/404 instead of 500', async () => {
    const role = await request(http)
      .patch('/api/v1/roles/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Whatever' })
      .expect(400);
    expect(role.body.error.code).toBe('VALIDATION_FAILED');

    await request(http)
      .delete('/api/v1/tenants/current/members/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);

    await request(http)
      .delete('/api/v1/auth/sessions/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);

    const website = await request(http)
      .get('/api/v1/websites/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
    expect(website.body.error.code).toBe('WEBSITE_NOT_FOUND');
  });

  it('revokes the whole refresh family on logout, including stale rotated tokens', async () => {
    await ownerAgent.post('/api/v1/auth/logout').expect(201);

    await request(http)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotatedAwayCookie)
      .expect(401);

    await ownerAgent.post('/api/v1/auth/refresh').expect(401);
  });

  it('invalidates access tokens on logout-all via tokenVersion', async () => {
    await request(http)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    await request(http)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(401);
  });

  it('revokes the family when a rotated token is reused after the grace window', async () => {
    const reuseEmail = uniqueEmail('reuse');
    const reuseAgent = request.agent(http);
    const registration = await reuseAgent
      .post('/api/v1/auth/register')
      .send({ name: 'Reuse', email: reuseEmail, password: PASSWORD })
      .expect(201);
    createdTenantIds.push((registration.body as AuthBody).tenants[0]!.id);

    const oldCookie = refreshCookie(reuseAgent);
    await reuseAgent.post('/api/v1/auth/refresh').expect(201);
    const currentCookie = refreshCookie(reuseAgent);

    const oldToken = oldCookie.split('=')[1]!;
    const oldHash = createHash('sha256').update(oldToken).digest('hex');
    await prisma.authSession.update({
      where: { refreshTokenHash: oldHash },
      data: { revokedAt: new Date(Date.now() - 31_000) },
    });

    const reused = await request(http)
      .post('/api/v1/auth/refresh')
      .set('Cookie', oldCookie)
      .expect(401);
    expect(reused.body.error.code).toBe('SESSION_REUSE_DETECTED');

    // The family tip is revoked as well.
    await request(http)
      .post('/api/v1/auth/refresh')
      .set('Cookie', currentCookie)
      .expect(401);
  });
});
