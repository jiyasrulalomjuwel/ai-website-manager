'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import {
  useConflicts,
  useConnections,
  useCreateConnection,
  useDeleteConnection,
  useResolveConflict,
  useSnapshots,
  useStartSync,
  useSyncRuns,
  useTestConnection,
  type ConnectionTestResult,
} from '@/lib/sync';
import { describeError } from '@/lib/errors';
import { buttonClass, cardClass, inputClass, secondaryButtonClass } from '@/components/ui';

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString() : '—';
}

export function SynchronizationPanel({ websiteId }: { websiteId: string }) {
  const { can } = useAuth();
  const connections = useConnections(websiteId);
  const runs = useSyncRuns(websiteId);
  const snapshots = useSnapshots(websiteId);
  const conflicts = useConflicts(websiteId);
  const createConnection = useCreateConnection(websiteId);
  const testConnection = useTestConnection(websiteId);
  const deleteConnection = useDeleteConnection(websiteId);
  const startSync = useStartSync(websiteId);
  const resolveConflict = useResolveConflict(websiteId);

  const connection = connections.data?.[0];
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [protocol, setProtocol] = useState('SFTP');
  const [hostname, setHostname] = useState('');
  const [port, setPort] = useState('');
  const [username, setUsername] = useState('');
  const [remoteRootPath, setRemoteRootPath] = useState('');
  const [authMethod, setAuthMethod] = useState<'PASSWORD' | 'SSH_KEY'>('PASSWORD');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');

  async function onCreate(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    try {
      await createConnection.mutateAsync({
        protocol,
        hostname,
        ...(port ? { port: Number(port) } : {}),
        username,
        remoteRootPath,
        authMethod,
        ...(authMethod === 'PASSWORD'
          ? { password }
          : { privateKey, ...(passphrase ? { passphrase } : {}) }),
      });
      setPassword('');
      setPrivateKey('');
      setPassphrase('');
      setMessage('Connection saved. Run a connection test next.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save the connection');
    }
  }

  async function onTest(write: boolean) {
    if (!connection) return;
    setTestResult(null);
    try {
      setTestResult(await testConnection.mutateAsync({ connectionId: connection.id, write }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Connection test failed');
    }
  }

  async function onDelete() {
    if (!connection) return;
    if (!window.confirm('Delete this connection? Sync history is kept.')) return;
    setMessage(null);
    try {
      await deleteConnection.mutateAsync(connection.id);
      setTestResult(null);
      setMessage('Connection deleted.');
    } catch (error) {
      setMessage(describeError(error));
    }
  }

  async function onResolve(fileId: string, resolution: 'KEEP_LOCAL' | 'KEEP_REMOTE') {
    setMessage(null);
    setResolvingId(fileId);
    try {
      await resolveConflict.mutateAsync({ fileId, resolution });
      setMessage('Conflict resolved.');
    } catch (error) {
      setMessage(describeError(error));
    } finally {
      setResolvingId(null);
    }
  }

  async function onSync(mode: 'INITIAL' | 'INCREMENTAL') {
    setMessage(null);
    try {
      await startSync.mutateAsync(mode);
      setMessage(mode === 'INITIAL' ? 'Initial import queued.' : 'Incremental sync queued.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to start sync');
    }
  }

  const activeRun = runs.data?.find((run) => run.status === 'PENDING' || run.status === 'RUNNING');

  return (
    <div className="space-y-4">
      {!connection && (
        <form onSubmit={onCreate} className={cardClass}>
          <div className="mb-3 text-sm font-medium">Remote connection</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="protocol">
                Protocol
              </label>
              <select
                id="protocol"
                className={inputClass}
                value={protocol}
                onChange={(event) => setProtocol(event.target.value)}
              >
                <option value="SFTP">SFTP</option>
                <option value="FTPS">FTPS</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="hostname">
                Hostname
              </label>
              <input
                id="hostname"
                required
                className={inputClass}
                value={hostname}
                onChange={(event) => setHostname(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="port">
                Port (optional)
              </label>
              <input
                id="port"
                inputMode="numeric"
                className={inputClass}
                placeholder={protocol === 'SFTP' ? '22' : '21'}
                value={port}
                onChange={(event) => setPort(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                required
                className={inputClass}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="root">
                Remote root path
              </label>
              <input
                id="root"
                required
                placeholder="/var/www/html"
                className={inputClass}
                value={remoteRootPath}
                onChange={(event) => setRemoteRootPath(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="auth">
                Authentication
              </label>
              <select
                id="auth"
                className={inputClass}
                value={authMethod}
                onChange={(event) => setAuthMethod(event.target.value as 'PASSWORD' | 'SSH_KEY')}
                disabled={protocol === 'FTPS'}
              >
                <option value="PASSWORD">Password</option>
                <option value="SSH_KEY">SSH private key</option>
              </select>
            </div>
            {authMethod === 'PASSWORD' ? (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="password">
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  className={inputClass}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            ) : (
              <>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="key">
                    Private key (PEM)
                  </label>
                  <textarea
                    id="key"
                    required
                    rows={4}
                    className={inputClass}
                    value={privateKey}
                    onChange={(event) => setPrivateKey(event.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="passphrase">
                    Passphrase (optional)
                  </label>
                  <input
                    id="passphrase"
                    type="password"
                    className={inputClass}
                    value={passphrase}
                    onChange={(event) => setPassphrase(event.target.value)}
                  />
                </div>
              </>
            )}
          </div>
          <div className="mt-3">
            <button type="submit" className={buttonClass} disabled={createConnection.isPending}>
              {createConnection.isPending ? 'Saving…' : 'Save connection'}
            </button>
          </div>
        </form>
      )}

      {connection && (
        <div className={cardClass}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-sm font-medium">{connection.label ?? connection.hostname}</div>
              <div className="text-xs text-[var(--muted)]">
                {connection.protocol} · {connection.username}@{connection.hostname}:
                {connection.port} · {connection.remoteRootPath}
              </div>
              <div className="mt-1 text-xs">
                Status:{' '}
                <span
                  className={
                    connection.connectionStatus === 'OK' ? 'text-emerald-300' : 'text-amber-300'
                  }
                >
                  {connection.connectionStatus}
                </span>
                {connection.lastVerifiedAt && (
                  <span className="text-[var(--muted)]">
                    {' '}
                    · verified {formatDate(connection.lastVerifiedAt)}
                  </span>
                )}
              </div>
              {connection.lastError && (
                <div className="mt-1 max-w-xl break-words text-xs text-red-300">
                  {connection.lastError}
                </div>
              )}
            </div>
            {can('connection.manage') && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => void onTest(false)}
                  disabled={testConnection.isPending}
                >
                  Test (read)
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => void onTest(true)}
                  disabled={testConnection.isPending}
                >
                  Test write
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => void onDelete()}
                  disabled={deleteConnection.isPending}
                >
                  Delete
                </button>
              </div>
            )}
          </div>

          {testResult && (
            <div
              className={`mt-3 rounded-md border px-3 py-2 text-xs ${
                testResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/30 bg-red-500/10 text-red-200'
              }`}
            >
              {testResult.ok ? (
                <>
                  Connected · read {String(testResult.permissions?.canRead)} · write{' '}
                  {String(testResult.permissions?.canWrite)} ·{' '}
                  {testResult.permissions?.listingSample ?? 0} entries
                  {testResult.hostKeyFingerprint && (
                    <div className="mt-1 break-all text-[var(--muted)]">
                      Host key: {testResult.hostKeyFingerprint}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {testResult.error?.code}: {testResult.error?.message}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {message && (
        <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
          {message}
        </div>
      )}

      {connection && can('sync.run') && (
        <div className={`${cardClass} flex flex-wrap items-center gap-2`}>
          <button
            type="button"
            className={buttonClass}
            onClick={() => void onSync('INITIAL')}
            disabled={startSync.isPending || Boolean(activeRun)}
          >
            Initial import
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void onSync('INCREMENTAL')}
            disabled={startSync.isPending || Boolean(activeRun)}
          >
            Incremental sync
          </button>
          {activeRun && (
            <span className="text-xs text-[var(--muted)]">
              {activeRun.mode} sync is {activeRun.status.toLowerCase()}…
            </span>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-[var(--border)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
            <tr>
              <th className="px-4 py-3">Sync run</th>
              <th className="px-4 py-3">Mode</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Started</th>
              <th className="px-4 py-3">Stats</th>
            </tr>
          </thead>
          <tbody>
            {runs.data?.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--muted)]">
                  No sync runs yet.
                </td>
              </tr>
            )}
            {runs.data?.map((run) => (
              <tr key={run.id} className="border-t border-[var(--border)]">
                <td className="px-4 py-2 font-mono text-xs">{run.id.slice(0, 8)}</td>
                <td className="px-4 py-2">{run.mode}</td>
                <td className="px-4 py-2">
                  <span
                    className={
                      run.status === 'COMPLETED'
                        ? 'text-emerald-300'
                        : run.status === 'FAILED'
                          ? 'text-red-300'
                          : 'text-amber-300'
                    }
                  >
                    {run.status}
                  </span>
                </td>
                <td className="px-4 py-2 text-[var(--muted)]">{formatDate(run.startedAt)}</td>
                <td className="px-4 py-2 text-xs text-[var(--muted)]">
                  {run.stats
                    ? `↓${run.stats.downloaded ?? 0} · ⚠${run.stats.conflicts ?? 0} · −${run.stats.deleted ?? 0}`
                    : run.error?.message ?? '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {snapshots.data && snapshots.data.length > 0 && (
        <div className={cardClass}>
          <div className="mb-2 text-sm font-medium">Latest snapshot</div>
          <div className="text-xs text-[var(--muted)]">
            {snapshots.data[0]!.totalFiles} files · {snapshots.data[0]!.changedFiles} changed ·{' '}
            {snapshots.data[0]!.deletedFiles} deleted · {snapshots.data[0]!.syncStatus} ·{' '}
            {formatDate(snapshots.data[0]!.createdAt)}
          </div>
        </div>
      )}

      {conflicts.data && conflicts.data.length > 0 && (
        <div className={cardClass}>
          <div className="mb-2 text-sm font-medium">Unresolved conflicts</div>
          <ul className="space-y-2">
            {conflicts.data.map((conflict) => (
              <li
                key={conflict.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono">{conflict.relativePath}</div>
                  <div className="text-[var(--muted)]">{conflict.error}</div>
                </div>
                {can('sync.run') && (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => void onResolve(conflict.id, 'KEEP_LOCAL')}
                      disabled={resolvingId === conflict.id}
                    >
                      Keep local
                    </button>
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => void onResolve(conflict.id, 'KEEP_REMOTE')}
                      disabled={resolvingId === conflict.id}
                    >
                      Keep remote
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
