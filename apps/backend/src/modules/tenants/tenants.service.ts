import { Injectable } from '@nestjs/common';
import { Prisma, type Role, type Tenant, type UserMembership } from '@aiwm/database';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { bootstrapTenant } from './tenant-bootstrap.js';
import type { CreateTenantInput, UpdateTenantInput } from './tenants.schemas.js';

export type MembershipWithRole = UserMembership & {
  role: Role;
  user: { id: string; name: string; email: string; status: string };
};

export interface MembershipActor {
  userId: string;
  roleName: string;
  permissions: string[];
}

const MEMBERSHIP_EXISTS = 'MEMBERSHIP_EXISTS';
const SYSTEM_ROLE_RANK: Record<string, number> = {
  owner: 4,
  admin: 3,
  member: 2,
  viewer: 1,
};

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService) {}

  async createForUser(userId: string, input: CreateTenantInput): Promise<Tenant> {
    return this.prisma.$transaction((tx) => bootstrapTenant(tx, userId, input.name));
  }

  async listForUser(userId: string): Promise<Array<{ tenant: Tenant; role: Role }>> {
    const memberships = await this.prisma.userMembership.findMany({
      where: { userId },
      include: { tenant: true, role: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((membership) => ({ tenant: membership.tenant, role: membership.role }));
  }

  async update(tenantId: string, input: UpdateTenantInput): Promise<Tenant> {
    return this.prisma.tenant.update({ where: { id: tenantId }, data: input });
  }

  async listMembers(tenantId: string): Promise<MembershipWithRole[]> {
    return this.prisma.userMembership.findMany({
      where: { tenantId },
      include: {
        role: true,
        user: { select: { id: true, name: true, email: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addMember(
    tenantId: string,
    actor: MembershipActor,
    email: string,
    roleId: string,
  ): Promise<MembershipWithRole> {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) {
      throw new AppError(
        ErrorCodes.NOT_FOUND,
        'No registered user with that email address',
        404,
      );
    }
    const role = await this.getRoleInTenant(this.prisma, tenantId, roleId);
    this.assertCanAssignRole(actor, role);

    try {
      return await this.prisma.userMembership.create({
        data: { userId: user.id, tenantId, roleId },
        include: {
          role: true,
          user: { select: { id: true, name: true, email: true, status: true } },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(
          MEMBERSHIP_EXISTS,
          'This user is already a member of the tenant. Use PATCH to change their role.',
          409,
        );
      }
      throw error;
    }
  }

  async updateMember(
    tenantId: string,
    actor: MembershipActor,
    membershipId: string,
    roleId: string,
  ): Promise<MembershipWithRole> {
    return this.prisma.$transaction(async (tx) => {
      // Lock every membership row of the tenant so concurrent demotions cannot race the
      // last-owner count (count + write are now atomic for this tenant).
      await this.lockTenantMemberships(tx, tenantId);
      const membership = await this.getMembership(tx, tenantId, membershipId);
      const newRole = await this.getRoleInTenant(tx, tenantId, roleId);

      this.assertCanManageMembership(actor, membership.role);
      this.assertCanAssignRole(actor, newRole);
      // Last-owner validation runs before the self check so a sole owner gets the
      // specific 409 (and the count is protected by the row locks above).
      await this.assertNotDemotingLastOwner(tx, tenantId, membership, newRole);
      this.assertNotSelf(actor, membership);

      return tx.userMembership.update({
        where: { id: membership.id },
        data: { roleId: newRole.id },
        include: {
          role: true,
          user: { select: { id: true, name: true, email: true, status: true } },
        },
      });
    });
  }

  async removeMember(
    tenantId: string,
    actor: MembershipActor,
    membershipId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockTenantMemberships(tx, tenantId);
      const membership = await this.getMembership(tx, tenantId, membershipId);

      this.assertCanManageMembership(actor, membership.role);

      if (membership.role.name === 'owner') {
        const owners = await tx.userMembership.count({
          where: { tenantId, role: { name: 'owner' } },
        });
        if (owners <= 1) {
          throw new AppError(
            ErrorCodes.CANNOT_REMOVE_LAST_OWNER,
            'The last owner of a tenant cannot be removed',
            409,
          );
        }
      }
      this.assertNotSelf(actor, membership);
      await tx.userMembership.delete({ where: { id: membership.id } });
    });
  }

  private async lockTenantMemberships(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "user_memberships" WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
  }

  private async getMembership(
    client: Prisma.TransactionClient,
    tenantId: string,
    membershipId: string,
  ): Promise<MembershipWithRole> {
    const membership = await client.userMembership.findFirst({
      where: { id: membershipId, tenantId },
      include: {
        role: true,
        user: { select: { id: true, name: true, email: true, status: true } },
      },
    });
    if (!membership) throw new AppError(ErrorCodes.NOT_FOUND, 'Membership not found', 404);
    return membership;
  }

  private async getRoleInTenant(
    client: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    roleId: string,
  ): Promise<Role> {
    const role = await client.role.findFirst({ where: { id: roleId, tenantId } });
    if (!role) throw new AppError(ErrorCodes.NOT_FOUND, 'Role not found in this tenant', 404);
    return role;
  }

  private assertNotSelf(actor: MembershipActor, membership: MembershipWithRole): void {
    if (membership.userId === actor.userId) {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'You cannot change your own membership',
        403,
      );
    }
  }

  /** Only owners may touch an owner; everyone else is capped by rank or permission subset. */
  private assertCanManageMembership(actor: MembershipActor, targetRole: Role): void {
    if (targetRole.name === 'owner' && actor.roleName !== 'owner') {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        "Only an owner can modify an owner's membership",
        403,
      );
    }
    if (actor.roleName === 'owner') return;

    const actorRank = SYSTEM_ROLE_RANK[actor.roleName];
    const targetRank = targetRole.isSystem ? SYSTEM_ROLE_RANK[targetRole.name] : undefined;
    if (actorRank !== undefined && targetRank !== undefined) {
      if (targetRank > actorRank) {
        throw new AppError(
          ErrorCodes.FORBIDDEN,
          'You cannot modify a member whose role outranks yours',
          403,
        );
      }
      return;
    }
    if (!targetRole.permissions.every((permission) => actor.permissions.includes(permission))) {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'You cannot modify a role that has permissions you do not hold',
        403,
      );
    }
  }

  /** Assignable roles are capped at the actor's rank; custom roles at their permission set. */
  private assertCanAssignRole(actor: MembershipActor, targetRole: Role): void {
    if (targetRole.name === 'owner' && actor.roleName !== 'owner') {
      throw new AppError(ErrorCodes.FORBIDDEN, 'Only an owner can grant the owner role', 403);
    }
    if (actor.roleName === 'owner') return;

    const actorRank = SYSTEM_ROLE_RANK[actor.roleName];
    const targetRank = targetRole.isSystem ? SYSTEM_ROLE_RANK[targetRole.name] : undefined;
    if (actorRank !== undefined && targetRank !== undefined) {
      if (targetRank > actorRank) {
        throw new AppError(
          ErrorCodes.FORBIDDEN,
          'You cannot assign a role that outranks your own',
          403,
        );
      }
      return;
    }
    if (!targetRole.permissions.every((permission) => actor.permissions.includes(permission))) {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'You cannot assign a role with permissions you do not hold',
        403,
      );
    }
  }

  private async assertNotDemotingLastOwner(
    tx: Prisma.TransactionClient,
    tenantId: string,
    membership: MembershipWithRole,
    newRole: Role,
  ): Promise<void> {
    if (membership.role.name !== 'owner') return;
    if (newRole.name === 'owner') return;
    const owners = await tx.userMembership.count({
      where: { tenantId, role: { name: 'owner' } },
    });
    if (owners <= 1) {
      throw new AppError(
        ErrorCodes.CANNOT_REMOVE_LAST_OWNER,
        'The last owner of a tenant cannot be demoted',
        409,
      );
    }
  }
}
