export type RemoteErrorCode =
  | 'DNS_FAILURE'
  | 'TCP_TIMEOUT'
  | 'AUTH_FAILED'
  | 'HOST_KEY_MISMATCH'
  | 'ROOT_NOT_FOUND'
  | 'READ_DENIED'
  | 'WRITE_DENIED'
  | 'PROTOCOL_ERROR';

export class RemoteConnectorError extends Error {
  constructor(
    public readonly code: RemoteErrorCode,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'RemoteConnectorError';
  }
}

/** Maps low-level driver errors to the stable error taxonomy shown to users. */
export function mapRemoteError(error: unknown, fallback: RemoteErrorCode = 'PROTOCOL_ERROR'): RemoteConnectorError {
  if (error instanceof RemoteConnectorError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();

  let code: RemoteErrorCode = fallback;
  if (lower.includes('enotfound') || lower.includes('getaddrinfo')) code = 'DNS_FAILURE';
  else if (lower.includes('etimedout') || lower.includes('timeout')) code = 'TCP_TIMEOUT';
  else if (lower.includes('authentication') || lower.includes('all configured authentication'))
    code = 'AUTH_FAILED';
  else if (lower.includes('permission denied') || lower.includes('eacces')) code = 'READ_DENIED';
  else if (lower.includes('no such file') || lower.includes('enoent')) code = 'ROOT_NOT_FOUND';
  else if (lower.includes('host key')) code = 'HOST_KEY_MISMATCH';

  return new RemoteConnectorError(code, message, error);
}
