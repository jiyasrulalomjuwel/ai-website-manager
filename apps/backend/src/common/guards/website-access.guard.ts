import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { WEBSITE_ACCESS_KEY } from '../decorators/metadata.decorators.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';

const TENANT_ADMIN_ROLES = new Set(['owner', 'admin']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class WebsiteAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const paramName = this.reflector.getAllAndOverride<string>(WEBSITE_ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!paramName) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawWebsiteId = request.params[paramName];
    const websiteId = typeof rawWebsiteId === 'string' ? rawWebsiteId : rawWebsiteId?.[0];
    if (!websiteId) return true;

    // A malformed id would otherwise reach PostgreSQL and surface as a 500.
    if (!UUID_PATTERN.test(websiteId)) {
      throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
    }

    if (!request.user || !request.tenant) {
      throw new AppError(ErrorCodes.UNAUTHORIZED, 'Authentication required', 401);
    }

    const website = await this.prisma.website.findFirst({
      where: { id: websiteId, tenantId: request.tenant.id, deletedAt: null },
    });
    if (!website) {
      throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
    }

    const isTenantAdmin = TENANT_ADMIN_ROLES.has(request.membership?.roleName ?? '');
    let websiteRole: string | null = null;

    if (!isTenantAdmin) {
      const member = await this.prisma.websiteMember.findUnique({
        where: { websiteId_userId: { websiteId, userId: request.user.id } },
      });
      if (!member) {
        // Never reveal that the website exists to non-members.
        throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
      }
      websiteRole = member.role;
    }

    request.website = website;
    request.websiteRole = isTenantAdmin ? 'OWNER' : (websiteRole ?? 'VIEWER');
    request.isTenantAdmin = isTenantAdmin;
    return true;
  }
}
