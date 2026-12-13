import { describe, expect, it } from 'vitest';
import { BUILTIN_AGENT_PROFILES } from '@aiwm/agent-profiles';
import { MockAgentRuntime } from './mock-runtime';
import { normalizeRuntimeEvent } from './event-normalizer';
import { RUNTIME_ACTIONS, toRuntimePermissionRules } from './permissions';
import type { AgentSessionConfig } from './contract';

const config: AgentSessionConfig = {
  taskRunId: 'run-1',
  workspaceDir: '/tmp/workspace',
  agentProfile: {
    slug: 'coding-agent',
    name: 'Coding Agent',
    systemPrompt: 'You are a coding agent.',
    permissionProfile: BUILTIN_AGENT_PROFILES.find((p) => p.slug === 'coding-agent')!
      .permissionProfile,
  },
  model: { provider: 'test', modelId: 'test-model' },
  timeoutMs: 1000,
  maxModelCalls: 5,
  budget: { maxCostUsd: 1 },
  environment: 'WORKSPACE_WRITE',
};

describe('permission translation', () => {
  it('denies everything by default and allows only the profile capabilities', () => {
    const rules = toRuntimePermissionRules(config.agentProfile.permissionProfile, '/tmp/workspace');
    const denies = rules.filter((rule) => rule.effect === 'deny' && rule.resource === '*');
    expect(denies.map((rule) => rule.action).sort()).toEqual(
      Object.values(RUNTIME_ACTIONS).sort(),
    );
    expect(rules).toContainEqual({
      action: RUNTIME_ACTIONS.EDIT,
      resource: '/tmp/workspace/**',
      effect: 'allow',
    });
    expect(rules).toContainEqual({
      action: RUNTIME_ACTIONS.READ,
      resource: '/tmp/workspace/.env',
      effect: 'deny',
    });
    expect(rules.some((rule) => rule.action === RUNTIME_ACTIONS.WEB_FETCH && rule.effect === 'allow')).toBe(false);
  });

  it('allows only the shell commands in the allowlist', () => {
    const rules = toRuntimePermissionRules(config.agentProfile.permissionProfile, '/tmp/workspace');
    const allowed = rules
      .filter((rule) => rule.action === RUNTIME_ACTIONS.BASH && rule.effect === 'allow')
      .map((rule) => rule.resource);
    expect(allowed).toContain('npm test');
    expect(allowed).not.toContain('rm -rf /');
  });
});

describe('event normalization', () => {
  it('maps text deltas and tool events for the matching session', () => {
    expect(
      normalizeRuntimeEvent({ type: 'session.text.delta', data: { sessionID: 's1', delta: 'hi' } }, 's1'),
    ).toEqual({ type: 'MESSAGE', role: 'assistant', text: 'hi' });

    expect(
      normalizeRuntimeEvent(
        { type: 'session.tool.called', data: { sessionID: 's1', name: 'bash', input: { command: 'ls' } } },
        's1',
      ),
    ).toMatchObject({ type: 'TOOL_CALL', tool: 'bash', status: 'STARTED' });

    expect(
      normalizeRuntimeEvent({ type: 'session.usage.updated', data: { sessionID: 's1', cost: 0.01, tokens: { input: 10, output: 5 } } }, 's1'),
    ).toEqual({ type: 'USAGE', inputTokens: 10, outputTokens: 5, modelCalls: 1, costUsd: 0.01 });
  });

  it('ignores events from other sessions and unknown event types', () => {
    expect(normalizeRuntimeEvent({ type: 'session.text.delta', data: { sessionID: 'other' } }, 's1')).toBeNull();
    expect(normalizeRuntimeEvent({ type: 'server.updated' }, 's1')).toBeNull();
  });
});

describe('MockAgentRuntime', () => {
  it('streams scripted events and returns a structured result', async () => {
    const runtime = new MockAgentRuntime({
      events: [{ type: 'MESSAGE', role: 'assistant', text: 'working' }],
      structured: { summary: 'done' },
      summary: 'done',
    });
    const session = await runtime.createSession(config);
    await session.send({ taskType: 'CUSTOM', instruction: 'do it', context: [] });

    const events = [];
    for await (const event of session.events()) events.push(event.type);
    expect(events).toEqual(['SESSION_STARTED', 'MESSAGE', 'SESSION_ENDED']);

    const result = await session.result();
    expect(result.status).toBe('SUCCEEDED');
    expect(result.structured).toEqual({ summary: 'done' });
  });

  it('reports cancellation', async () => {
    const runtime = new MockAgentRuntime();
    const session = await runtime.createSession(config);
    await session.cancel();
    const result = await session.result();
    expect(result.status).toBe('CANCELLED');
  });
});
