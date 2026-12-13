import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission, AppError, ErrorCodes } from '@aiwm/shared';
import { PERMISSIONS_KEY } from '../decorators/metadata.decorators.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!hasPermission(request.permissions ?? [], required)) {
      throw new AppError(ErrorCodes.FORBIDDEN, 'Insufficient permissions', 403);
    }
    return true;
  }
}
