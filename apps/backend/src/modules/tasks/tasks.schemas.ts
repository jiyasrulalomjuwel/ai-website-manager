import { z } from 'zod';
import { TaskCategories, TaskStatuses } from '@aiwm/shared';

export const createTaskSchema = z.object({
  websiteId: z.uuid(),
  // The instruction is stored verbatim; only reject blank input, never trim it.
  instruction: z
    .string()
    .min(1)
    .max(100_000)
    .refine((value) => value.trim().length > 0, { message: 'Instruction must not be blank' }),
  taskTemplateId: z.uuid().optional(),
  modelProfileId: z.uuid().optional(),
  agentProfileId: z.uuid().optional(),
  executionPolicy: z.record(z.string(), z.unknown()).optional(),
});

export const listTasksQuerySchema = z.object({
  websiteId: z.uuid().optional(),
  status: z.enum(TaskStatuses).optional(),
  taskType: z.enum(TaskCategories).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const taskEventsQuerySchema = z.object({
  afterSeq: z.coerce.number().int().min(0).default(0),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
export type TaskEventsQuery = z.infer<typeof taskEventsQuerySchema>;
