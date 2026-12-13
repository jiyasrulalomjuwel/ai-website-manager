import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Tenant, User } from '@aiwm/database';
import type { AuthenticatedRequest } from '../auth/auth.types.js';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user as User,
);

export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Tenant =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().tenant as Tenant,
);

export const CurrentPermissions = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string[] =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().permissions ?? [],
);

export const CurrentRole = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().membership?.roleName ?? '',
);

export const CurrentWebsite = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().website,
);

export const CurrentWebsiteRole = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().websiteRole ?? '',
);
