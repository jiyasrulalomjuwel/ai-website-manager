import { z } from 'zod';

const baseFields = {
  label: z.string().trim().max(100).optional(),
  protocol: z.enum(['SFTP', 'FTPS']),
  hostname: z.string().trim().min(1).max(253),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  username: z.string().trim().min(1).max(100),
  remoteRootPath: z.string().trim().min(1).max(1024),
};

const passwordAuth = z.object({
  ...baseFields,
  authMethod: z.literal('PASSWORD'),
  password: z.string().min(1).max(4096),
});

const keyAuth = z.object({
  ...baseFields,
  authMethod: z.literal('SSH_KEY'),
  privateKey: z.string().min(1).max(16384),
  passphrase: z.string().max(1024).optional(),
});

export const createConnectionSchema = z
  .discriminatedUnion('authMethod', [passwordAuth, keyAuth])
  .superRefine((value, ctx) => {
    if (value.protocol === 'FTPS' && value.authMethod === 'SSH_KEY') {
      ctx.addIssue({
        code: 'custom',
        message: 'FTPS uses password authentication, not SSH keys',
        path: ['authMethod'],
      });
    }
  });

export const updateConnectionSchema = z.object({
  label: z.string().trim().max(100).nullable().optional(),
  hostname: z.string().trim().min(1).max(253).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  username: z.string().trim().min(1).max(100).optional(),
  remoteRootPath: z.string().trim().min(1).max(1024).optional(),
  password: z.string().min(1).max(4096).optional(),
  privateKey: z.string().min(1).max(16384).optional(),
  passphrase: z.string().max(1024).nullable().optional(),
});

export const testConnectionSchema = z.object({
  write: z.boolean().default(false),
});

export type CreateConnectionInput = z.infer<typeof createConnectionSchema>;
export type UpdateConnectionInput = z.infer<typeof updateConnectionSchema>;
export type TestConnectionInput = z.infer<typeof testConnectionSchema>;
