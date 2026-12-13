import { z } from 'zod';
import { PERMISSIONS } from '@aiwm/shared';

const permissionSchema = z.enum(PERMISSIONS);

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(50),
  permissions: z.array(permissionSchema).max(PERMISSIONS.length),
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(50).optional(),
  permissions: z.array(permissionSchema).max(PERMISSIONS.length).optional(),
});

export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
