import type { PermissionProfile } from './permissions.js';
import type { AgentCategory } from './permissions.js';

export interface BuiltinAgentProfile {
  slug: string;
  name: string;
  category: AgentCategory;
  description: string;
  systemPrompt: string;
  permissionProfile: PermissionProfile;
}

const baseFilesystem = {
  read: 'WORKSPACE_READONLY' as const,
  write: 'NONE' as const,
  allowedPaths: ['**'],
  deniedPaths: ['.env', '.env.*', '*.pem', '*.key', '.git/hooks/**'],
};

const noShell = { enabled: false, mode: 'NONE' as const, allowedCommands: [] };
const noWeb = { enabled: false, allowedDomains: [] as string[], fetchOnly: true };
const noBrowser = { enabled: false, allowedDomains: [] as string[] };
const noMcp = { servers: [] };
const noSubagents = { allowed: false, maxDepth: 0 };

export const BUILTIN_AGENT_PROFILES: BuiltinAgentProfile[] = [
  {
    slug: 'seo-auditor',
    name: 'SEO Auditor',
    category: 'SEO',
    description: 'Read-only technical SEO analysis and explanation of deterministic findings.',
    systemPrompt:
      'You are an SEO auditor. Analyze the provided findings and page evidence. Do not invent URLs or metrics. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: baseFilesystem,
      shell: noShell,
      web: { enabled: true, allowedDomains: '*', fetchOnly: true },
      browser: noBrowser,
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: true, allowlist: [] },
    },
  },
  {
    slug: 'analytics-analyst',
    name: 'Analytics Analyst',
    category: 'ANALYTICS',
    description: 'Read-only interpretation of Search Console and Analytics data provided in context.',
    systemPrompt:
      'You are an analytics analyst. Interpret the provided Search Console and GA4 metrics. Be precise about periods and dimensions. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: { ...baseFilesystem, read: 'NONE' },
      shell: noShell,
      web: noWeb,
      browser: noBrowser,
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: false, allowlist: [] },
    },
  },
  {
    slug: 'ui-auditor',
    name: 'UI Auditor',
    category: 'UI',
    description: 'Read-only visual and responsive review of rendered pages and screenshots.',
    systemPrompt:
      'You are a UI auditor. Review screenshots and layout metrics for visual defects, responsiveness and navigation problems. Cite the evidence you were given. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: baseFilesystem,
      shell: noShell,
      web: noWeb,
      browser: { enabled: true, allowedDomains: '*' },
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: true, allowlist: [] },
    },
  },
  {
    slug: 'product-researcher',
    name: 'Product Researcher',
    category: 'RESEARCH',
    description: 'Read-only product and price research with official-source preference.',
    systemPrompt:
      'You are a product researcher. Prefer official manufacturer sources, then official distributors. Never state a price without a source URL. If evidence is ambiguous, say so. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: baseFilesystem,
      shell: noShell,
      web: { enabled: true, allowedDomains: '*', fetchOnly: true },
      browser: noBrowser,
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: true, allowlist: [] },
    },
  },
  {
    slug: 'coding-agent',
    name: 'Coding Agent',
    category: 'CODING',
    description: 'Edits source files inside a task worktree only; cannot deploy or read secrets.',
    systemPrompt:
      'You are a coding agent working inside an isolated task worktree. Make the smallest correct change, keep the build and tests green, and summarize the diff. Never touch files outside the worktree. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: {
        read: 'WORKSPACE',
        write: 'WORKSPACE_WRITE',
        allowedPaths: ['**'],
        deniedPaths: ['.env', '.env.*', '*.pem', '*.key', '.git/hooks/**', '../**'],
      },
      shell: {
        enabled: true,
        mode: 'ALLOWLIST',
        allowedCommands: ['npm test', 'npm run build', 'npx tsc --noEmit', 'git diff', 'git status'],
      },
      web: noWeb,
      browser: noBrowser,
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: false, allowlist: [] },
    },
  },
  {
    slug: 'qa-reviewer',
    name: 'QA Reviewer',
    category: 'QA',
    description: 'Read-only review of changes, tests and regression risk.',
    systemPrompt:
      'You are a QA reviewer. Check the proposed change for correctness, regressions, security issues and missing tests. Do not modify files. Return only the requested structured output.',
    permissionProfile: {
      version: 1,
      filesystem: baseFilesystem,
      shell: {
        enabled: true,
        mode: 'ALLOWLIST',
        allowedCommands: ['npm test', 'npm run build', 'npx tsc --noEmit'],
      },
      web: noWeb,
      browser: noBrowser,
      mcp: noMcp,
      subagents: noSubagents,
      network: { allowed: false, allowlist: [] },
    },
  },
];
