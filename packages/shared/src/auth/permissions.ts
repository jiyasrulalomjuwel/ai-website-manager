export const PERMISSIONS = [
  // Tenant & access
  'tenant.manage',
  'tenant.members.manage',
  'tenant.roles.manage',
  // Websites
  'website.create',
  'website.read',
  'website.update',
  'website.delete',
  'website.members.manage',
  // Connections & sync
  'connection.read',
  'connection.manage',
  'sync.read',
  'sync.run',
  // Workspace
  'workspace.read',
  'workspace.git',
  // Automation & tasks
  'automation.read',
  'automation.manage',
  'automation.run',
  'task.create',
  'task.read',
  'task.cancel',
  'task.retry',
  // Agents
  'agent.read',
  'agent.manage',
  // Integrations
  'integration.read',
  'integration.manage',
  // Research & products
  'research.read',
  'research.run',
  'product.read',
  'product.manage',
  // Approvals & deployment
  'approval.read',
  'approval.review',
  'deployment.read',
  'deployment.run',
  'deployment.rollback',
  // Cost
  'usage.read',
  'budget.manage',
  // System
  'audit.read',
  'settings.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSIONS];

const READ_PERMISSIONS = PERMISSIONS.filter((permission) => permission.endsWith('.read'));

const MEMBER_PERMISSIONS: Permission[] = [
  ...READ_PERMISSIONS,
  'task.create',
  'task.cancel',
  'task.retry',
  'automation.run',
  'sync.run',
  'research.run',
  'workspace.read',
];

const ADMIN_PERMISSIONS: Permission[] = ALL_PERMISSIONS.filter(
  (permission) =>
    permission !== 'tenant.manage' &&
    permission !== 'deployment.run' &&
    permission !== 'deployment.rollback',
);

export interface SystemRoleDefinition {
  name: string;
  permissions: Permission[];
}

/** System roles seeded per tenant. `owner` is immutable and always has all permissions. */
export const SYSTEM_ROLE_DEFINITIONS: Record<string, SystemRoleDefinition> = {
  owner: { name: 'owner', permissions: ALL_PERMISSIONS },
  admin: { name: 'admin', permissions: ADMIN_PERMISSIONS },
  member: { name: 'member', permissions: MEMBER_PERMISSIONS },
  viewer: { name: 'viewer', permissions: READ_PERMISSIONS },
};

export function hasPermission(granted: string[], required: string | string[]): boolean {
  const needed = Array.isArray(required) ? required : [required];
  return needed.every((permission) => granted.includes(permission));
}
