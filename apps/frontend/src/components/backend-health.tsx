'use client';

import { useEffect, useState } from 'react';

type Health = {
  status: string;
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
};

type State = { kind: 'loading' } | { kind: 'ok'; health: Health } | { kind: 'error'; message: string };

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

export function BackendHealth() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/api/v1/health`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as Health;
      })
      .then((health) => {
        if (!cancelled) setState({ kind: 'ok', health });
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setState({ kind: 'error', message: error instanceof Error ? error.message : 'Unknown error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="text-xs uppercase tracking-widest text-[var(--muted)]">Backend health</div>
      {state.kind === 'loading' && <div className="mt-2 text-sm text-[var(--muted)]">Checking…</div>}
      {state.kind === 'ok' && (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-medium">{state.health.service}</span>
          <span className="text-[var(--muted)]">
            v{state.health.version} · up {state.health.uptimeSeconds}s
          </span>
        </div>
      )}
      {state.kind === 'error' && (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <span className="inline-block h-2 w-2 rounded-full bg-red-400" />
          <span>Unreachable</span>
          <span className="text-[var(--muted)]">{state.message}</span>
        </div>
      )}
    </div>
  );
}
