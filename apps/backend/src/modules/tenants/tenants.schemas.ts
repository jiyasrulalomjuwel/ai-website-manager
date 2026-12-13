import { z } from 'zod';

export const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(100),
});

export const updateTenantSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
});

export const addMemberSchema = z.object({
  email: z.email().max(254),
  roleId: z.uuid(),
});

export const updateMemberSchema = z.object({
  roleId: z.uuid(),
});

export type CreateTenantInput = z.infer<typeof createTenantSchema>;
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
