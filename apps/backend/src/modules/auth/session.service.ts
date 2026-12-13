import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthSession, User } from '@aiwm/database';
import type { AppConfig } from '@aiwm/shared';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { APP_CONFIG } from '../../config/config.module.js';

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

export interface RotatedSession {
  session: AuthSession;
  refreshToken: string;
  user: User;
}

const REUSE_GRACE_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async create(
    userId: string,
    activeTenantId: string | null,
    meta: SessionMeta,
  ): Promise<{ session: AuthSession; refreshToken: string }> {
    const refreshToken = randomBytes(32).toString('base64url');
    const familyCreatedAt = new Date();
    const session = await this.prisma.authSession.create({
      data: {
        userId,
        refreshTokenHash: hashToken(refreshToken),
        familyId: randomUUID(),
        familyCreatedAt,
        activeTenantId,
        userAgent: meta.userAgent,
        ip: meta.ip,
        expiresAt: this.expiryDate(familyCreatedAt),
      },
    });
    return { session, refreshToken };
  }

  async rotate(rawToken: string, meta: SessionMeta): Promise<RotatedSession> {
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: hashToken(rawToken) },
      include: { user: true },
    });

    if (!session) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Invalid session', 401);
    }

    if (session.revokedAt) {
      const rotatedRecently = Date.now() - session.revokedAt.getTime() < REUSE_GRACE_MS;
      if (!rotatedRecently) {
        await this.revokeFamily(session.familyId);
        this.logger.warn(`Refresh token reuse detected for user ${session.userId}; family revoked`);
        throw new AppError(
          ErrorCodes.SESSION_REUSE_DETECTED,
          'Session reuse detected. Please sign in again.',
          401,
        );
      }
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Session already rotated', 401);
    }

    if (this.isBeyondAbsoluteLifetime(session.familyCreatedAt)) {
      await this.revokeFamily(session.familyId);
      throw new AppError(
        ErrorCodes.UNAUTHORIZED,
        'Session has reached its maximum lifetime. Please sign in again.',
        401,
      );
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Session expired', 401);
    }
    if (session.user.status !== 'ACTIVE') {
      throw new AppError(ErrorCodes.USER_DISABLED, 'User is disabled', 403);
    }

    const refreshToken = randomBytes(32).toString('base64url');
    const rotated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.authSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date(), lastUsedAt: new Date() },
      });
      if (claimed.count === 0) return null;

      const created = await tx.authSession.create({
        data: {
          userId: session.userId,
          refreshTokenHash: hashToken(refreshToken),
          familyId: session.familyId,
          familyCreatedAt: session.familyCreatedAt,
          activeTenantId: session.activeTenantId,
          userAgent: meta.userAgent ?? session.userAgent,
          ip: meta.ip ?? session.ip,
          expiresAt: this.expiryDate(session.familyCreatedAt),
        },
      });
      await tx.authSession.update({
        where: { id: session.id },
        data: { replacedBySessionId: created.id },
      });
      return created;
    });

    if (!rotated) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Session already rotated', 401);
    }

    return { session: rotated, refreshToken, user: session.user };
  }

  async updateActiveTenant(sessionId: string, userId: string, tenantId: string): Promise<void> {
    const result = await this.prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { activeTenantId: tenantId, lastUsedAt: new Date() },
    });
    if (result.count === 0) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Session is no longer active', 401);
    }
  }

  async revokeByToken(rawToken: string): Promise<void> {
    // Look up even an already-revoked token so a stale logout still kills the family tip.
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: hashToken(rawToken) },
    });
    if (!session) return;
    await this.revokeFamily(session.familyId);
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async listActive(userId: string): Promise<AuthSession[]> {
    return this.prisma.authSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const result = await this.prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Session not found', 404);
    }
  }

  private isBeyondAbsoluteLifetime(familyCreatedAt: Date): boolean {
    const absoluteMaxMs = this.config.REFRESH_TOKEN_ABSOLUTE_MAX_DAYS * DAY_MS;
    return Date.now() - familyCreatedAt.getTime() >= absoluteMaxMs;
  }

  private expiryDate(familyCreatedAt: Date): Date {
    const sliding = Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * DAY_MS;
    const absolute = familyCreatedAt.getTime() + this.config.REFRESH_TOKEN_ABSOLUTE_MAX_DAYS * DAY_MS;
    return new Date(Math.min(sliding, absolute));
  }
}
