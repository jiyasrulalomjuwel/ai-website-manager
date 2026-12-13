import type {
  AgentInstruction,
  AgentResult,
  AgentRuntime,
  AgentRuntimeEvent,
  AgentSessionConfig,
  AgentSessionHandle,
  RuntimeHealth,
} from './contract.js';

export interface MockScript {
  events?: AgentRuntimeEvent[];
  rawText?: string;
  structured?: unknown;
  summary?: string;
  usage?: Partial<AgentResult['usage']>;
  status?: AgentResult['status'];
  error?: AgentResult['error'];
  sendDelayMs?: number;
}

/** Deterministic runtime for tests, local development and CI (no model calls). */
export class MockAgentRuntime implements AgentRuntime {
  constructor(private readonly script: MockScript = {}) {}

  async health(): Promise<RuntimeHealth> {
    return { available: true, version: 'mock' };
  }

  async createSession(config: AgentSessionConfig): Promise<AgentSessionHandle> {
    return new MockSession(config, this.script);
  }
}

class MockSession implements AgentSessionHandle {
  readonly id: string;
  private cancelled = false;

  constructor(
    private readonly config: AgentSessionConfig,
    private readonly script: MockScript,
  ) {
    this.id = `mock-${config.taskRunId}`;
  }

  async send(_instruction: AgentInstruction): Promise<void> {
    if (this.script.sendDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, this.script.sendDelayMs));
    }
  }

  async *events(): AsyncIterable<AgentRuntimeEvent> {
    yield { type: 'SESSION_STARTED', sessionId: this.id, model: this.config.model.modelId };
    for (const event of this.script.events ?? []) {
      if (this.cancelled) break;
      yield event;
    }
    yield {
      type: 'SESSION_ENDED',
      reason: this.cancelled ? 'CANCELLED' : this.script.status === 'FAILED' ? 'FAILED' : 'COMPLETED',
    };
  }

  async result(): Promise<AgentResult> {
    const status =
      this.script.status ?? (this.cancelled ? ('CANCELLED' as const) : ('SUCCEEDED' as const));
    return {
      status,
      structured: this.script.structured ?? { summary: this.script.summary ?? 'Mock result' },
      summary: this.script.summary ?? 'Mock result',
      rawText: this.script.rawText ?? JSON.stringify(this.script.structured ?? {}),
      usage: {
        inputTokens: this.script.usage?.inputTokens ?? 100,
        outputTokens: this.script.usage?.outputTokens ?? 50,
        modelCalls: this.script.usage?.modelCalls ?? 1,
        estimatedCostUsd: this.script.usage?.estimatedCostUsd ?? 0.001,
      },
      artifacts: [],
      ...(this.script.error ? { error: this.script.error } : {}),
    };
  }

  async cancel(_reason?: string): Promise<void> {
    this.cancelled = true;
  }

  async close(): Promise<void> {
    // nothing to release
  }
}
