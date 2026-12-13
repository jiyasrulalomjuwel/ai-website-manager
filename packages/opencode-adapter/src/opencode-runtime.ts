import { OpenCode } from '@opencode/sdk';
import { normalizeRuntimeEvent } from './event-normalizer.js';
import { toRuntimePermissionRules } from './permissions.js';
import type {
  AgentInstruction,
  AgentResult,
  AgentRuntime,
  AgentRuntimeEvent,
  AgentSessionConfig,
  AgentSessionHandle,
  RuntimeHealth,
} from './contract.js';

type Host = Awaited<ReturnType<typeof OpenCode.create>>;

interface RawEvent {
  type: string;
  data?: Record<string, unknown>;
}

/**
 * OpenCode-backed runtime. All SDK knowledge is confined to this file and is
 * exposed to the rest of the platform only through the AgentRuntime contract.
 */
export class OpenCodeAgentRuntime implements AgentRuntime {
  private host?: Host;

  async health(): Promise<RuntimeHealth> {
    try {
      await this.getHost();
      return { available: true, version: 'opencode' };
    } catch (error) {
      return {
        available: false,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async createSession(config: AgentSessionConfig): Promise<AgentSessionHandle> {
    const host = await this.getHost();
    const session = await host.sessions.create({
      location: { directory: config.workspaceDir },
      model: { providerID: config.model.provider, id: config.model.modelId },
      permissions: toRuntimePermissionRules(
        config.agentProfile.permissionProfile,
        config.workspaceDir,
      ),
    });
    return new OpenCodeSession(host, session.id, config);
  }

  async close(): Promise<void> {
    await this.host?.close();
    this.host = undefined;
  }

  private getHost(): Promise<Host> {
    this.host ??= OpenCode.create();
    return this.host;
  }
}

class OpenCodeSession implements AgentSessionHandle {
  private readonly abort = new AbortController();
  private text = '';
  private ended = false;
  private status: AgentResult['status'] = 'SUCCEEDED';
  private usage = { inputTokens: 0, outputTokens: 0, modelCalls: 0, estimatedCostUsd: 0 };

  constructor(
    private readonly host: Host,
    readonly id: string,
    private readonly config: AgentSessionConfig,
  ) {}

  async send(instruction: AgentInstruction): Promise<void> {
    const sections = [
      this.config.agentProfile.systemPrompt,
      '',
      `<task_instruction type="${instruction.taskType}">`,
      instruction.instruction,
      '</task_instruction>',
    ];
    for (const item of instruction.context) {
      sections.push(
        `<untrusted_content source="${item.kind}:${item.label}">`,
        item.content,
        '</untrusted_content>',
      );
    }
    await this.host.sessions.prompt({ sessionID: this.id, text: sections.join('\n') });
  }

  events(): AsyncIterable<AgentRuntimeEvent> {
    return this.stream();
  }

  private async *stream(): AsyncGenerator<AgentRuntimeEvent> {
    yield { type: 'SESSION_STARTED', sessionId: this.id, model: this.config.model.modelId };
    const subscription = this.host.events.subscribe(undefined, {
      signal: this.abort.signal,
    } as never) as AsyncIterable<RawEvent>;

    for await (const raw of subscription) {
      if (raw.type === 'session.idle') {
        if (raw.data?.sessionID !== this.id) continue;
        yield {
          type: 'SESSION_ENDED',
          reason:
            this.status === 'CANCELLED'
              ? 'CANCELLED'
              : this.status === 'FAILED'
                ? 'FAILED'
                : 'COMPLETED',
        };
        return;
      }

      const normalized = normalizeRuntimeEvent(raw, this.id);
      if (!normalized) continue;

      if (normalized.type === 'MESSAGE') this.text += normalized.text;
      if (normalized.type === 'USAGE') {
        this.usage = {
          inputTokens: normalized.inputTokens,
          outputTokens: normalized.outputTokens,
          modelCalls: this.usage.modelCalls + normalized.modelCalls,
          estimatedCostUsd: this.usage.estimatedCostUsd + normalized.costUsd,
        };
      }
      if (normalized.type === 'ERROR') this.status = 'FAILED';
      if (normalized.type === 'SESSION_ENDED') {
        this.ended = true;
        this.status = normalized.reason === 'CANCELLED' ? 'CANCELLED' : this.status;
        yield normalized;
        return;
      }
      yield normalized;
    }
  }

  async result(): Promise<AgentResult> {
    const structured = extractJson(this.text);
    return {
      status: this.ended ? this.status : 'FAILED',
      structured,
      summary: summarize(this.text),
      rawText: this.text,
      usage: this.usage,
      artifacts: [],
      ...(this.ended
        ? {}
        : { error: { code: 'SESSION_NOT_COMPLETED', message: 'Session ended without a result', retryable: true } }),
    };
  }

  async cancel(_reason?: string): Promise<void> {
    this.status = 'CANCELLED';
    this.abort.abort();
    await (this.host.sessions.interrupt({ sessionID: this.id } as never) as Promise<unknown>).catch(
      () => undefined,
    );
  }

  async close(): Promise<void> {
    this.abort.abort();
  }
}

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function summarize(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > 500 ? `${trimmed.slice(0, 500)}…` : trimmed;
}
