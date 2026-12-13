import { z } from 'zod';
import { ScheduleTypes } from '@aiwm/shared';

const jsonObjectSchema = z.record(z.string(), z.unknown());

export const createAutomationSchema = z.object({
  websiteId: z.uuid(),
  taskTemplateId: z.uuid().optional(),
  name: z.string().trim().min(2).max(120),
  scheduleType: z.enum(ScheduleTypes),
  cronExpression: z.string().trim().max(120).optional(),
  runAt: z.coerce.date().optional(),
  timezone: z.string().trim().max(64).optional(),
  customPrompt: z.string().max(100_000).optional(),
  executionPolicy: jsonObjectSchema.optional(),
  retryPolicy: jsonObjectSchema.optional(),
  enabled: z.boolean().optional(),
});

export const createWebsiteAutomationSchema = createAutomationSchema.omit({ websiteId: true });

export const updateAutomationSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  taskTemplateId: z.uuid().nullable().optional(),
  scheduleType: z.enum(ScheduleTypes).optional(),
  cronExpression: z.string().trim().max(120).nullable().optional(),
  runAt: z.coerce.date().nullable().optional(),
  timezone: z.string().trim().max(64).optional(),
  customPrompt: z.string().max(100_000).nullable().optional(),
  executionPolicy: jsonObjectSchema.optional(),
  retryPolicy: jsonObjectSchema.optional(),
  enabled: z.boolean().optional(),
});

export const listAutomationsQuerySchema = z.object({
  websiteId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const pauseAutomationSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .default({});

export type CreateAutomationInput = z.infer<typeof createAutomationSchema>;
export type CreateWebsiteAutomationInput = z.infer<typeof createWebsiteAutomationSchema>;
export type UpdateAutomationInput = z.infer<typeof updateAutomationSchema>;
export type ListAutomationsQuery = z.infer<typeof listAutomationsQuerySchema>;
export type PauseAutomationInput = z.infer<typeof pauseAutomationSchema>;
