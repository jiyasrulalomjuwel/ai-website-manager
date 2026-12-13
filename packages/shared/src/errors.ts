export const ErrorCodes = {
  // Generic
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // Auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  SESSION_REUSE_DETECTED: 'SESSION_REUSE_DETECTED',
  TENANT_INACTIVE: 'TENANT_INACTIVE',
  USER_DISABLED: 'USER_DISABLED',
  USER_EXISTS: 'USER_EXISTS',

  // Tenancy
  MEMBERSHIP_NOT_FOUND: 'MEMBERSHIP_NOT_FOUND',
  ROLE_IN_USE: 'ROLE_IN_USE',
  CANNOT_REMOVE_LAST_OWNER: 'CANNOT_REMOVE_LAST_OWNER',

  // Websites
  WEBSITE_NOT_FOUND: 'WEBSITE_NOT_FOUND',
  WEBSITE_DOMAIN_EXISTS: 'WEBSITE_DOMAIN_EXISTS',

  // Connections / sync
  CONNECTION_FAILED: 'CONNECTION_FAILED',
  CONNECTION_NOT_FOUND: 'CONNECTION_NOT_FOUND',
  SYNC_ALREADY_RUNNING: 'SYNC_ALREADY_RUNNING',
  PATH_ESCAPE: 'PATH_ESCAPE',

  // Tasks
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  INVALID_TASK_TRANSITION: 'INVALID_TASK_TRANSITION',
  TASK_ALREADY_RUNNING: 'TASK_ALREADY_RUNNING',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  WEBSITE_BUSY: 'WEBSITE_BUSY',

  // Agents / runtime
  AGENT_NOT_FOUND: 'AGENT_NOT_FOUND',
  MODEL_NOT_AVAILABLE: 'MODEL_NOT_AVAILABLE',
  RUNTIME_UNAVAILABLE: 'RUNTIME_UNAVAILABLE',
  INVALID_AGENT_OUTPUT: 'INVALID_AGENT_OUTPUT',

  // Approvals / deployment
  APPROVAL_INVALID: 'APPROVAL_INVALID',
  DEPLOYMENT_FAILED: 'DEPLOYMENT_FAILED',
  ROLLBACK_FAILED: 'ROLLBACK_FAILED',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details: unknown;
    requestId: string | null;
  };
}

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
    public readonly details: unknown = null,
  ) {
    super(message);
    this.name = 'AppError';
  }

  toEnvelope(requestId: string | null = null): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        details: this.details,
        requestId,
      },
    };
  }
}
