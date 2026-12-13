import { z } from 'zod';
import { WebsiteRoles, WebsiteStatuses, WebsiteTypes } from '@aiwm/shared';

const websiteTypeSchema = z.enum(WebsiteTypes);
const websiteStatusSchema = z.enum(WebsiteStatuses);

export const createWebsiteSchema = z.object({
  name: z.string().trim().min(2).max(120),
  domain: z.string().trim().min(3).max(253),
  websiteType: websiteTypeSchema.default('GENERAL'),
  framework: z.string().trim().max(60).optional(),
  timezone: z.string().trim().max(64).optional(),
  preferredLanguage: z.string().trim().max(16).optional(),
});

export const updateWebsiteSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  domain: z.string().trim().min(3).max(253).optional(),
  websiteType: websiteTypeSchema.optional(),
  framework: z.string().trim().max(60).nullable().optional(),
  status: websiteStatusSchema.optional(),
});

export const listWebsitesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  status: websiteStatusSchema.optional(),
  search: z.string().trim().max(120).optional(),
});

export const updateWebsiteSettingsSchema = z.object({
  timezone: z.string().trim().max(64).optional(),
  preferredLanguage: z.string().trim().max(16).optional(),
  defaultModelProfileId: z.uuid().nullable().optional(),
  automationPolicy: z.record(z.string(), z.unknown()).optional(),
  deploymentPolicy: z.record(z.string(), z.unknown()).optional(),
});

export const addWebsiteMemberSchema = z.object({
  email: z.email().max(254),
  role: z.enum(WebsiteRoles),
});

export const updateWebsiteMemberSchema = z.object({
  role: z.enum(WebsiteRoles),
});

export type CreateWebsiteInput = z.infer<typeof createWebsiteSchema>;
export type UpdateWebsiteInput = z.infer<typeof updateWebsiteSchema>;
export type ListWebsitesQuery = z.infer<typeof listWebsitesQuerySchema>;
export type UpdateWebsiteSettingsInput = z.infer<typeof updateWebsiteSettingsSchema>;
export type AddWebsiteMemberInput = z.infer<typeof addWebsiteMemberSchema>;
export type UpdateWebsiteMemberInput = z.infer<typeof updateWebsiteMemberSchema>;
