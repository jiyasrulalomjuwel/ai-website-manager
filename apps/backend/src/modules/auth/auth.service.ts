import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { Prisma, type AuthSession, type Tenant, type User } from '@aiwm/database';
import type { AppConfig } from '@aiwm/shared';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { APP_CONFIG } from '../../config/config.module.js';
import { bootstrapTenant } from '../tenants/tenant-bootstrap.js';
import { hashPassword, isCommonPassword, verifyPassword } from './password.js';
import { LoginRateLimiter } from './login-rate-limiter.js';
import { SessionService, type SessionMeta } from './session.service.js';
import { toPublicUser, type PublicUser, type TenantSummary } from '../../common/auth/auth.types.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
  tenants: TenantSummary[];
}

export interface PublicSession {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date;
  current: boolean;
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly sessions: SessionService,
    private readonly rateLimiter: LoginRateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async register(input: RegisterInput, meta: SessionMeta): Promise<AuthTokens> {
    if (!this.config.ALLOW_REGISTRATION) {
      throw new AppError(ErrorCodes.FORBIDDEN, 'Registration is disabled', 403);
    }
    this.rateLimiter.assertRegistrationAllowed(meta.ip);
    this.rateLimiter.recordRegistrationAttempt(meta.ip);
    if (isCommonPassword(input.password)) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'This password is too common. Choose a stronger password.',
        400,
      );
    }
    const email = input.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new AppError(ErrorCodes.USER_EXISTS, 'An account with this email already exists', 409);
    }

    const passwordHash = await hashPassword(input.password);
    let created: { user: User; tenant: Tenant };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: { name: input.name, email, passwordHash },
        });
        const createdTenant = await bootstrapTenant(
          tx,
          createdUser.id,
          input.tenantName ?? `${input.name}'s workspace`,
        );
        return { user: createdUser, tenant: createdTenant };
      });
    } catch (error) {
      // Two concurrent registrations for the same email race past the lookup above.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(ErrorCodes.USER_EXISTS, 'An account with this email already exists', 409);
      }
      throw error;
    }
    const { user, tenant } = created;

    const { session, refreshToken } = await this.sessions.create(user.id, tenant.id, meta);
    const accessToken = await this.signAccessToken(user, session.id, tenant.id);
    return {
      accessToken,
      refreshToken,
      user: toPublicUser(user),
      tenants: await this.tenantSummaries(user.id),
    };
  }

  async login(input: LoginInput, meta: SessionMeta): Promise<AuthTokens> {
    const email = input.email.toLowerCase();
    this.rateLimiter.assertLoginAllowed(email, meta.ip);

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await verifyPassword(await this.getDummyHash(), input.password);
      this.rateLimiter.recordLoginFailure(email, meta.ip);
      throw new AppError(ErrorCodes.INVALID_CREDENTIALS, 'Invalid email or password', 401);
    }

    const valid = await verifyPassword(user.passwordHash, input.password);
    if (!valid) {
      this.rateLimiter.recordLoginFailure(email, meta.ip);
      throw new AppError(ErrorCodes.INVALID_CREDENTIALS, 'Invalid email or password', 401);
    }
    if (user.status !== 'ACTIVE') {
      throw new AppError(ErrorCodes.USER_DISABLED, 'This account is disabled', 403);
    }

    this.rateLimiter.resetLogin(email, meta.ip);
    const membership = await this.prisma.userMembership.findFirst({
      where: { userId: user.id, tenant: { status: 'ACTIVE' } },
      orderBy: { createdAt: 'asc' },
    });
    const { session, refreshToken } = await this.sessions.create(
      user.id,
      membership?.tenantId ?? null,
      meta,
    );
    const accessToken = await this.signAccessToken(user, session.id, membership?.tenantId ?? null);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    return {
      accessToken,
      refreshToken,
      user: toPublicUser(user),
      tenants: await this.tenantSummaries(user.id),
    };
  }

  async refresh(rawToken: string, meta: SessionMeta): Promise<AuthTokens> {
    const { session, refreshToken, user } = await this.sessions.rotate(rawToken, meta);
    const accessToken = await this.signAccessToken(user, session.id, session.activeTenantId);
    return {
      accessToken,
      refreshToken,
      user: toPublicUser(user),
      tenants: await this.tenantSummaries(user.id),
    };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.sessions.revokeByToken(rawToken);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessions.revokeAllForUser(userId);
    await this.prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
  }

  async me(
    user: User,
    tenant: Tenant,
    permissions: string[],
  ): Promise<{ user: PublicUser; tenant: Tenant; permissions: string[]; tenants: TenantSummary[] }> {
    return {
      user: toPublicUser(user),
      tenant,
      permissions,
      tenants: await this.tenantSummaries(user.id),
    };
  }

  async switchTenant(user: User, sessionId: string, tenantId: string): Promise<{ accessToken: string }> {
    const membership = await this.prisma.userMembership.findUnique({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      include: { tenant: true },
    });
    if (!membership || membership.tenant.status !== 'ACTIVE') {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Tenant not found', 404);
    }
    await this.sessions.updateActiveTenant(sessionId, user.id, tenantId);
    return { accessToken: await this.signAccessToken(user, sessionId, tenantId) };
  }

  async listSessions(userId: string, currentSessionId: string | undefined): Promise<PublicSession[]> {
    const sessions = await this.sessions.listActive(userId);
    return sessions.map((session: AuthSession) => ({
      id: session.id,
      userAgent: session.userAgent,
      ip: session.ip,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt,
      current: session.id === currentSessionId,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    await this.sessions.revokeSession(userId, sessionId);
  }

  private async signAccessToken(
    user: User,
    sessionId: string,
    preferredTenantId: string | null,
  ): Promise<string> {
    const membership = preferredTenantId
      ? await this.prisma.userMembership.findUnique({
          where: { userId_tenantId: { userId: user.id, tenantId: preferredTenantId } },
          include: { tenant: true, role: true },
        })
      : null;

    const resolved =
      membership && membership.tenant.status === 'ACTIVE'
        ? membership
        : await this.prisma.userMembership.findFirst({
            where: { userId: user.id, tenant: { status: 'ACTIVE' } },
            include: { tenant: true, role: true },
            orderBy: { createdAt: 'asc' },
          });

    if (!resolved) {
      throw new AppError(
        ErrorCodes.TENANT_INACTIVE,
        'No active tenant membership for this user',
        403,
      );
    }

    return this.jwt.signAsync(
      {
        sub: user.id,
        sid: sessionId,
        tid: resolved.tenantId,
        role: resolved.role.name,
        tv: user.tokenVersion,
        jti: randomUUID(),
      },
      { expiresIn: this.config.JWT_ACCESS_TTL as unknown as number },
    );
  }

  private async tenantSummaries(userId: string): Promise<TenantSummary[]> {
    const memberships = await this.prisma.userMembership.findMany({
      where: { userId },
      include: { tenant: true, role: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((membership) => ({
      id: membership.tenant.id,
      name: membership.tenant.name,
      status: membership.tenant.status,
      role: membership.role.name,
    }));
  }

  private getDummyHash(): Promise<string> {
    if (!this.dummyHash) {
      // Never cache a rejected promise: a transient failure would poison every later login.
      this.dummyHash = hashPassword(randomUUID()).catch((error: unknown) => {
        this.dummyHash = undefined;
        throw error;
      });
    }
    return this.dummyHash;
  }
}
