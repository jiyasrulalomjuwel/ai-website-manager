export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details: unknown = null,
    public readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  skipRefresh?: boolean;
}

type SessionExpiredListener = () => void;

const sessionExpiredListeners = new Set<SessionExpiredListener>();

/**
 * Subscribes to "the session can no longer be refreshed" events. The returned
 * function unsubscribes. AuthProvider uses this to reset its state so the
 * dashboard can redirect to /login.
 */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function expireSession(): void {
  setAccessToken(null);
  for (const listener of sessionExpiredListeners) listener();
}

type RefreshResult = 'refreshed' | 'expired' | 'unavailable';

let refreshPromise: Promise<RefreshResult> | null = null;

async function refreshSession(): Promise<RefreshResult> {
  refreshPromise ??= (async (): Promise<RefreshResult> => {
    try {
      const response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      // A 401 means the refresh cookie is gone/invalid: the session is over.
      if (response.status === 401) return 'expired';
      // Server or network trouble is transient: do not sign the user out.
      if (!response.ok) return 'unavailable';
      const data = (await response.json()) as { accessToken: string };
      setAccessToken(data.accessToken);
      return 'refreshed';
    } catch {
      return 'unavailable';
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const send = () =>
    fetch(`${API_URL}/api/v1${path}`, {
      method: options.method ?? 'GET',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

  let response = await send();

  const canRefresh =
    response.status === 401 &&
    !options.skipRefresh &&
    !path.startsWith('/auth/refresh') &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register');

  if (canRefresh) {
    const refresh = await refreshSession();
    if (refresh === 'refreshed') {
      response = await send();
      if (response.status === 401) expireSession();
    } else if (refresh === 'expired') {
      expireSession();
    } else {
      throw new ApiError(
        'NETWORK_ERROR',
        'Unable to reach the server to refresh the session',
        0,
      );
    }
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string; details?: unknown; requestId?: string } }
      | null;
    throw new ApiError(
      body?.error?.code ?? `HTTP_${response.status}`,
      body?.error?.message ?? `Request failed (${response.status})`,
      response.status,
      body?.error?.details ?? null,
      body?.error?.requestId ?? null,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
