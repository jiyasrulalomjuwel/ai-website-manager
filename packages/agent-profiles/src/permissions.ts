import { z } from 'zod';

const globList = z.array(z.string().min(1)).max(200);

/**
 * Explicit, deny-by-default capability profile for an agent. No capability is
 * inherited from a parent agent; the OpenCode adapter translates this into the
 * runtime's tool and permission configuration.
 */
export const permissionProfileSchema = z
  .object({
    version: z.literal(1),
    filesystem: z.object({
      read: z.enum(['WORKSPACE', 'WORKSPACE_READONLY', 'NONE']),
      write: z.enum(['WORKSPACE_WRITE', 'NONE']),
      allowedPaths: globList,
      deniedPaths: globList,
    }),
    shell: z.object({
      enabled: z.boolean(),
      mode: z.enum(['ALLOWLIST', 'NONE']),
      allowedCommands: z.array(z.string().min(1)).max(100),
    }),
    web: z.object({
      enabled: z.boolean(),
      allowedDomains: z.union([z.literal('*'), z.array(z.string().min(1))]),
      fetchOnly: z.boolean(),
    }),
    browser: z.object({
      enabled: z.boolean(),
      allowedDomains: z.union([z.literal('*'), z.array(z.string().min(1))]),
    }),
    mcp: z.object({ servers: z.array(z.string()) }),
    subagents: z.object({ allowed: z.boolean(), maxDepth: z.number().int().min(0).max(1) }),
    network: z.object({ allowed: z.boolean(), allowlist: z.array(z.string()) }),
  })
  .superRefine((profile, ctx) => {
    if (profile.filesystem.write !== 'NONE' && profile.filesystem.read === 'NONE') {
      ctx.addIssue({
        code: 'custom',
        path: ['filesystem', 'write'],
        message: 'Write access requires read access',
      });
    }
    if (profile.shell.enabled && profile.shell.mode === 'ALLOWLIST' && profile.shell.allowedCommands.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['shell', 'allowedCommands'],
        message: 'Allowlisted shell mode requires at least one command',
      });
    }
    if (profile.subagents.allowed === false && profile.subagents.maxDepth > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['subagents', 'maxDepth'],
        message: 'maxDepth must be 0 when subagents are disabled',
      });
    }
  });

export type PermissionProfile = z.infer<typeof permissionProfileSchema>;

export function validatePermissionProfile(input: unknown): PermissionProfile {
  return permissionProfileSchema.parse(input);
}

/** Ranked capability ceiling per agent category (custom profiles cannot exceed it). */
export const CATEGORY_CEILINGS = {
  SEO: { write: false, shell: false, browser: false },
  ANALYTICS: { write: false, shell: false, browser: false },
  UI: { write: false, shell: false, browser: true },
  RESEARCH: { write: false, shell: false, browser: false },
  CODING: { write: true, shell: true, browser: false },
  QA: { write: false, shell: true, browser: false },
  GENERAL: { write: false, shell: false, browser: false },
} as const;

export type AgentCategory = keyof typeof CATEGORY_CEILINGS;

export function assertWithinCategoryCeiling(category: AgentCategory, profile: PermissionProfile): void {
  const ceiling = CATEGORY_CEILINGS[category];
  if (!ceiling.write && profile.filesystem.write !== 'NONE') {
    throw new Error(`${category} agents cannot have workspace write access`);
  }
  if (!ceiling.shell && profile.shell.enabled) {
    throw new Error(`${category} agents cannot have shell access`);
  }
  if (!ceiling.browser && profile.browser.enabled) {
    throw new Error(`${category} agents cannot have browser access`);
  }
}
