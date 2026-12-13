import type { PermissionProfile } from '@aiwm/agent-profiles';

export interface RuntimeHealth {
  available: boolean;
  version?: string;
  detail?: string;
}

export interface ModelProfileSnapshot {
  provider: string;
  modelId: string;
  displayName?: string;
}

export interface AgentProfileSnapshot {
  slug: string;
  name: string;
  systemPrompt: string;
  permissionProfile: PermissionProfile;
}

export interface AgentSessionConfig {
  taskRunId: string;
  workspaceDir: string;
  agentProfile: AgentProfileSnapshot;
  model: ModelProfileSnapshot;
  timeoutMs: number;
  maxModelCalls: number;
  budget: { maxCostUsd: number };
  environment: 'READ_ONLY' | 'WORKSPACE_WRITE';
}

export interface AgentContextItem {
  kind: 'finding' | 'page' | 'metric' | 'product' | 'file' | 'text';
  label: string;
  content: string;
}

export interface AgentInstruction {
  taskType: string;
  instruction: string;
  context: AgentContextItem[];
}

export type AgentRuntimeEvent =
  | { type: 'SESSION_STARTED'; sessionId: string; model: string }
  | { type: 'MESSAGE'; role: 'assistant'; text: string }
  | {
      type: 'TOOL_CALL';
      tool: string;
      inputSummary: string;
      status: 'STARTED' | 'COMPLETED' | 'ERROR';
      durationMs?: number;
    }
  | { type: 'PERMISSION_REQUEST'; tool: string; decision: 'AUTO_ALLOWED' | 'AUTO_DENIED' }
  | { type: 'USAGE'; inputTokens: number; outputTokens: number; modelCalls: number; costUsd: number }
  | { type: 'ERROR'; code: string; message: string; retryable: boolean }
  | { type: 'SESSION_ENDED'; reason: 'COMPLETED' | 'CANCELLED' | 'TIMED_OUT' | 'FAILED' };

export interface AgentArtifact {
  kind: string;
  path: string;
  mime: string;
}

export interface AgentResult {
  status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';
  structured: unknown;
  summary: string;
  rawText: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    modelCalls: number;
    estimatedCostUsd: number;
  };
  artifacts: AgentArtifact[];
  error?: { code: string; message: string; retryable: boolean };
}

export interface AgentSessionHandle {
  /** Provider session id. */
  readonly id: string;
  send(instruction: AgentInstruction): Promise<void>;
  events(): AsyncIterable<AgentRuntimeEvent>;
  result(): Promise<AgentResult>;
  cancel(reason?: string): Promise<void>;
  close(): Promise<void>;
}

/** The only interface the rest of the application knows. OpenCode is an implementation detail. */
export interface AgentRuntime {
  health(): Promise<RuntimeHealth>;
  createSession(config: AgentSessionConfig): Promise<AgentSessionHandle>;
  close?(): Promise<void>;
}
