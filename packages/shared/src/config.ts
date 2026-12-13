import { z } from 'zod';

/** Development-only defaults that must never be used in production. */
const DEV_JWT_ACCESS_SECRET = 'dev-only-change-me-00000000000000000000000000000000';
const DEV_SECRET_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

const booleanString = (defaultValue: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((value) =>
      value === undefined ? defaultValue : value === 'true' || value === '1',
    );

const intString = (defaultValue: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((value) => (value === undefined || value === '' ? defaultValue : Number(value)))
    .pipe(z.number().int().min(min));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BACKEND_PORT: intString(8000, 1),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  DEFAULT_TIMEZONE: z.string().default('Asia/Dhaka'),

  DATABASE_URL: z
    .string()
    .default('postgresql://app:app@localhost:5432/ai_website_manager'),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default(DEV_JWT_ACCESS_SECRET),
  JWT_ACCESS_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: intString(30, 1),
  REFRESH_TOKEN_ABSOLUTE_MAX_DAYS: intString(90, 1),
  COOKIE_DOMAIN: z.string().default('localhost'),
  COOKIE_SECURE: booleanString(false),
  ALLOW_REGISTRATION: booleanString(true),

  SECRET_ENCRYPTION_KEY: z
    .string()
    .default(DEV_SECRET_ENCRYPTION_KEY),
  SECRET_KEY_VERSION: intString(1, 1),

  WORKSPACE_ROOT: z.string().default('./.workspaces'),
  ARTIFACT_ROOT: z.string().default('./.artifacts'),
  BACKUP_ROOT: z.string().default('./infrastructure/backups'),
  WORKSPACE_MAX_BYTES: intString(5 * 1024 * 1024 * 1024, 1024),

  OPENCODE_BIN: z.string().default('opencode'),
  OPENCODE_MODEL_DEFAULT: z.string().optional(),
  OPENCODE_EXECUTION_TIMEOUT_MS: intString(15 * 60 * 1000, 1000),

  WORKER_PROFILES: z.string().default('all'),
  WORKER_HEALTH_PORT: intString(8010, 1),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_OAUTH_REDIRECT: z.string().url().optional(),

  SMTP_URL: z.string().optional(),

  ALLOW_PRIVATE_WEBSITE_HOSTS: booleanString(false),
}).superRefine((config, ctx) => {
  if (config.NODE_ENV !== 'production') return;
  if (config.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_ACCESS_SECRET'],
      message:
        'JWT_ACCESS_SECRET is still the development default; set a unique secret before running in production',
    });
  }
  if (config.SECRET_ENCRYPTION_KEY === DEV_SECRET_ENCRYPTION_KEY) {
    ctx.addIssue({
      code: 'custom',
      path: ['SECRET_ENCRYPTION_KEY'],
      message:
        'SECRET_ENCRYPTION_KEY is still the development default; set a unique key before running in production',
    });
  }
});

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.join('\n')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `- ${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return parsed.data;
}
