import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { IS_PUBLIC_KEY } from '../decorators/metadata.decorators.js';
import type { AccessTokenPayload, AuthenticatedRequest } from '../auth/auth.types.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Authentication required', 401);
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, { clockTolerance: 5 });
    } catch {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Invalid or expired token', 401);
    }
    if (!payload.sub || !payload.sid) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Invalid or expired token', 401);
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'ACTIVE' || user.tokenVersion !== payload.tv) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Invalid or expired token', 401);
    }

    request.user = user;
    request.auth = payload;
    return true;
  }
}
