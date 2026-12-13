import type { Prisma, Tenant } from '@aiwm/database';
import { SYSTEM_ROLE_DEFINITIONS } from '@aiwm/shared';

/** Creates a tenant with its system roles and an owner membership. Must run inside a transaction. */
export async function bootstrapTenant(
  tx: Prisma.TransactionClient,
  ownerUserId: string,
  name: string,
): Promise<Tenant> {
  const tenant = await tx.tenant.create({ data: { name } });

  const roles = await Promise.all(
    Object.values(SYSTEM_ROLE_DEFINITIONS).map((definition) =>
      tx.role.create({
        data: {
          tenantId: tenant.id,
          name: definition.name,
          permissions: definition.permissions,
          isSystem: true,
        },
      }),
    ),
  );

  const ownerRole = roles.find((role) => role.name === 'owner');
  if (!ownerRole) throw new Error('Owner role was not created');

  await tx.userMembership.create({
    data: { userId: ownerUserId, tenantId: tenant.id, roleId: ownerRole.id },
  });

  return tenant;
}
