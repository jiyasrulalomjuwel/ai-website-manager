import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { IS_PUBLIC_KEY } from '../decorators/metadata.decorators.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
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
    const auth = request.auth;
    if (!auth) return true;

    const membership = await this.prisma.userMembership.findUnique({
      where: { userId_tenantId: { userId: auth.sub, tenantId: auth.tid } },
      include: { tenant: true, role: true },
    });

    if (!membership) {
      throw new AppError(ErrorCodes.MEMBERSHIP_NOT_FOUND, 'Tenant not found', 404);
    }
    if (membership.tenant.status !== 'ACTIVE') {
      throw new AppError(ErrorCodes.TENANT_INACTIVE, 'Tenant is not active', 403);
    }

    request.tenant = membership.tenant;
    request.membership = {
      id: membership.id,
      roleId: membership.roleId,
      roleName: membership.role.name,
    };
    request.permissions = membership.role.permissions;
    return true;
  }
}
