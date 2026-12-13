import { Injectable } from '@nestjs/common';
import type { Role } from '@aiwm/database';
import { ALL_PERMISSIONS, AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import type { CreateRoleInput, UpdateRoleInput } from './roles.schemas.js';

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string): Promise<{ roles: Role[]; permissionCatalog: string[] }> {
    const roles = await this.prisma.role.findMany({
      where: { tenantId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
    return { roles, permissionCatalog: ALL_PERMISSIONS };
  }

  async create(tenantId: string, actorPermissions: string[], input: CreateRoleInput): Promise<Role> {
    this.assertCanGrant(actorPermissions, input.permissions);
    const existing = await this.prisma.role.findUnique({
      where: { tenantId_name: { tenantId, name: input.name } },
    });
    if (existing) {
      throw new AppError(ErrorCodes.CONFLICT, 'A role with this name already exists', 409);
    }
    return this.prisma.role.create({
      data: {
        tenantId,
        name: input.name,
        permissions: input.permissions,
        isSystem: false,
      },
    });
  }

  async update(
    tenantId: string,
    actorPermissions: string[],
    roleId: string,
    input: UpdateRoleInput,
  ): Promise<Role> {
    const role = await this.get(tenantId, roleId);
    if (role.isSystem) {
      throw new AppError(ErrorCodes.FORBIDDEN, 'System roles cannot be modified', 409);
    }
    if (input.permissions) {
      this.assertCanGrant(actorPermissions, input.permissions);
    }
    return this.prisma.role.update({ where: { id: role.id }, data: input });
  }

  async remove(tenantId: string, roleId: string): Promise<void> {
    const role = await this.get(tenantId, roleId);
    if (role.isSystem) {
      throw new AppError(ErrorCodes.FORBIDDEN, 'System roles cannot be deleted', 409);
    }
    const inUse = await this.prisma.userMembership.count({ where: { roleId: role.id } });
    if (inUse > 0) {
      throw new AppError(ErrorCodes.ROLE_IN_USE, 'Role is assigned to members', 409);
    }
    await this.prisma.role.delete({ where: { id: role.id } });
  }

  private assertCanGrant(actorPermissions: string[], requested: string[]): void {
    const notHeld = requested.filter((permission) => !actorPermissions.includes(permission));
    if (notHeld.length > 0) {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        `You cannot grant permissions you do not hold: ${notHeld.join(', ')}`,
        403,
      );
    }
  }

  private async get(tenantId: string, roleId: string): Promise<Role> {
    const role = await this.prisma.role.findFirst({ where: { id: roleId, tenantId } });
    if (!role) throw new AppError(ErrorCodes.NOT_FOUND, 'Role not found', 404);
    return role;
  }
}
