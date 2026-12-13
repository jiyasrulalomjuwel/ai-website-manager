import type { PermissionProfile } from '@aiwm/agent-profiles';

export interface RuntimePermissionRule {
  action: string;
  resource: string;
  effect: 'allow' | 'deny' | 'ask';
}

/**
 * OpenCode permission actions used by this adapter. They are confirmed against
 * the runtime permission schema during the M5 integration smoke test.
 */
export const RUNTIME_ACTIONS = {
  READ: 'read',
  EDIT: 'edit',
  BASH: 'bash',
  WEB_FETCH: 'webfetch',
  BROWSER: 'browser',
  MCP: 'mcp',
  TASK: 'task',
} as const;

/**
 * Translates our deny-by-default profile into the runtime's rule list.
 * A catch-all deny is emitted first for every action family so that a missing
 * capability can never fall back to the runtime default.
 */
export function toRuntimePermissionRules(
  profile: PermissionProfile,
  workspaceDir: string,
): RuntimePermissionRule[] {
  const rules: RuntimePermissionRule[] = [];
  const root = workspaceDir.replace(/\/$/, '');
  const actions = Object.values(RUNTIME_ACTIONS);

  for (const action of actions) rules.push({ action, resource: '*', effect: 'deny' });

  if (profile.filesystem.read !== 'NONE') {
    rules.push({ action: RUNTIME_ACTIONS.READ, resource: `${root}/**`, effect: 'allow' });
    for (const denied of profile.filesystem.deniedPaths) {
      rules.push({ action: RUNTIME_ACTIONS.READ, resource: `${root}/${denied}`, effect: 'deny' });
    }
  }
  if (profile.filesystem.write === 'WORKSPACE_WRITE') {
    rules.push({ action: RUNTIME_ACTIONS.EDIT, resource: `${root}/**`, effect: 'allow' });
    for (const denied of profile.filesystem.deniedPaths) {
      rules.push({ action: RUNTIME_ACTIONS.EDIT, resource: `${root}/${denied}`, effect: 'deny' });
    }
  }

  if (profile.shell.enabled && profile.shell.mode === 'ALLOWLIST') {
    for (const command of profile.shell.allowedCommands) {
      rules.push({ action: RUNTIME_ACTIONS.BASH, resource: command, effect: 'allow' });
    }
  }

  if (profile.web.enabled) {
    const domains = profile.web.allowedDomains;
    if (domains === '*') {
      rules.push({ action: RUNTIME_ACTIONS.WEB_FETCH, resource: '*', effect: 'allow' });
    } else {
      for (const domain of domains) {
        rules.push({ action: RUNTIME_ACTIONS.WEB_FETCH, resource: domain, effect: 'allow' });
      }
    }
  }

  if (profile.browser.enabled) {
    const domains = profile.browser.allowedDomains;
    if (domains === '*') {
      rules.push({ action: RUNTIME_ACTIONS.BROWSER, resource: '*', effect: 'allow' });
    } else {
      for (const domain of domains) {
        rules.push({ action: RUNTIME_ACTIONS.BROWSER, resource: domain, effect: 'allow' });
      }
    }
  }

  for (const server of profile.mcp.servers) {
    rules.push({ action: RUNTIME_ACTIONS.MCP, resource: server, effect: 'allow' });
  }

  if (profile.subagents.allowed) {
    rules.push({ action: RUNTIME_ACTIONS.TASK, resource: '*', effect: 'allow' });
  }

  return rules;
}
