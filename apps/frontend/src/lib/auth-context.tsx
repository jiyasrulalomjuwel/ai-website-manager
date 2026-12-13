'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError, apiFetch, onSessionExpired, setAccessToken } from './api';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  status: string;
}

export interface TenantSummary {
  id: string;
  name: string;
  status: string;
  role: string;
}

interface MeResponse {
  user: AuthUser;
  tenant: { id: string; name: string; status: string };
  permissions: string[];
  tenants: TenantSummary[];
}

interface AuthState {
  loading: boolean;
  user: AuthUser | null;
  tenant: { id: string; name: string; status: string } | null;
  permissions: string[];
  tenants: TenantSummary[];
}

interface AuthContextValue extends AuthState {
  login: (email: string, password: string) => Promise<void>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    tenantName?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  switchTenant: (tenantId: string) => Promise<void>;
  can: (permission: string) => boolean;
  refresh: () => Promise<void>;
}

const EMPTY: AuthState = {
  loading: true,
  user: null,
  tenant: null,
  permissions: [],
  tenants: [],
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(EMPTY);
  const queryClient = useQueryClient();
  // Bumped whenever an auth transition happens, so a slow initial /auth/me
  // response cannot overwrite the state produced by login/switch/logout.
  const generation = useRef(0);

  const applyMe = useCallback((me: MeResponse) => {
    setState({
      loading: false,
      user: me.user,
      tenant: me.tenant,
      permissions: me.permissions,
      tenants: me.tenants,
    });
  }, []);

  const loadMe = useCallback(async () => {
    const me = await apiFetch<MeResponse>('/auth/me');
    applyMe(me);
  }, [applyMe]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const current = generation.current;

    const attempt = async () => {
      if (generation.current !== current) return;
      try {
        const me = await apiFetch<MeResponse>('/auth/me');
        if (!cancelled && generation.current === current) applyMe(me);
      } catch (error) {
        if (cancelled || generation.current !== current) return;
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          // 401: the session is gone. Other 4xx: the request cannot succeed as-is.
          setState({ ...EMPTY, loading: false });
          return;
        }
        // Transient network/server error: keep the loading state and retry
        // instead of treating the user as signed out.
        retryTimer = setTimeout(() => void attempt(), 3000);
      }
    };

    void attempt();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [applyMe]);

  useEffect(
    () =>
      onSessionExpired(() => {
        setState({ ...EMPTY, loading: false });
      }),
    [],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await apiFetch<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: { email, password },
        skipRefresh: true,
      });
      generation.current += 1;
      setAccessToken(result.accessToken);
      queryClient.clear();
      await loadMe();
    },
    [loadMe, queryClient],
  );

  const register = useCallback(
    async (input: { name: string; email: string; password: string; tenantName?: string }) => {
      const result = await apiFetch<{ accessToken: string }>('/auth/register', {
        method: 'POST',
        body: input,
        skipRefresh: true,
      });
      generation.current += 1;
      setAccessToken(result.accessToken);
      queryClient.clear();
      await loadMe();
    },
    [loadMe, queryClient],
  );

  const logout = useCallback(async () => {
    generation.current += 1;
    try {
      await apiFetch('/auth/logout', { method: 'POST', skipRefresh: true });
    } finally {
      setAccessToken(null);
      queryClient.clear();
      setState({ ...EMPTY, loading: false });
    }
  }, [queryClient]);

  const switchTenant = useCallback(
    async (tenantId: string) => {
      const result = await apiFetch<{ accessToken: string }>('/auth/switch-tenant', {
        method: 'POST',
        body: { tenantId },
      });
      generation.current += 1;
      setAccessToken(result.accessToken);
      // Drop tenant A's cached data before loading tenant B's identity.
      queryClient.clear();
      await loadMe();
    },
    [loadMe, queryClient],
  );

  const can = useCallback(
    (permission: string) => state.permissions.includes(permission),
    [state.permissions],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, login, register, logout, switchTenant, can, refresh: loadMe }),
    [state, login, register, logout, switchTenant, can, loadMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
