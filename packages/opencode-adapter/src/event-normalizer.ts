import type { AgentRuntimeEvent } from './contract.js';

interface RawRuntimeEvent {
  type: string;
  data?: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function sessionIdOf(event: RawRuntimeEvent): string | undefined {
  const id = event.data?.sessionID;
  return typeof id === 'string' ? id : undefined;
}

function tokenCount(tokens: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = tokens[key];
    if (typeof value === 'number') return value;
  }
  const cache = asRecord(tokens.cache);
  for (const key of keys) {
    const value = cache[key];
    if (typeof value === 'number') return value;
  }
  return 0;
}

/**
 * Normalizes an OpenCode runtime event into our provider-neutral event shape.
 * Returns null for events of other sessions or events we do not surface.
 */
export function normalizeRuntimeEvent(
  event: RawRuntimeEvent,
  sessionId: string,
): AgentRuntimeEvent | null {
  if (sessionIdOf(event) !== sessionId) return null;
  const data = asRecord(event.data);

  switch (event.type) {
    case 'session.text.delta':
      return { type: 'MESSAGE', role: 'assistant', text: String(data.delta ?? '') };
    case 'session.tool.called':
      return {
        type: 'TOOL_CALL',
        tool: String(data.name ?? data.tool ?? 'tool'),
        inputSummary: summarize(data.input),
        status: 'STARTED',
      };
    case 'session.tool.success':
      return {
        type: 'TOOL_CALL',
        tool: String(data.name ?? data.tool ?? 'tool'),
        inputSummary: '',
        status: 'COMPLETED',
        ...(typeof data.duration === 'number' ? { durationMs: data.duration } : {}),
      };
    case 'session.tool.failed':
      return {
        type: 'TOOL_CALL',
        tool: String(data.name ?? data.tool ?? 'tool'),
        inputSummary: '',
        status: 'ERROR',
      };
    case 'session.usage.updated': {
      const tokens = asRecord(data.tokens);
      return {
        type: 'USAGE',
        inputTokens: tokenCount(tokens, ['input', 'inputTokens', 'prompt']),
        outputTokens: tokenCount(tokens, ['output', 'outputTokens', 'completion']),
        modelCalls: 1,
        costUsd: asNumber(data.cost),
      };
    }
    case 'permission.asked':
      return {
        type: 'PERMISSION_REQUEST',
        tool: String(data.action ?? 'tool'),
        decision: 'AUTO_ALLOWED',
      };
    case 'session.execution.failed':
      return {
        type: 'ERROR',
        code: 'SESSION_EXECUTION_FAILED',
        message: String(asRecord(data.error).message ?? 'Agent execution failed'),
        retryable: true,
      };
    case 'session.execution.interrupted':
      return { type: 'SESSION_ENDED', reason: 'CANCELLED' };
    case 'session.execution.succeeded':
      return { type: 'SESSION_ENDED', reason: 'COMPLETED' };
    default:
      return null;
  }
}

function summarize(value: unknown): string {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}
