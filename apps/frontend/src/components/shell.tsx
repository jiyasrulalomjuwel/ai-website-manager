'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { describeError } from '@/lib/errors';

const NAV_SECTIONS: Array<{
  label: string;
  items: Array<{ label: string; href?: string }>;
}> = [
  {
    label: 'Manage',
    items: [
      { label: 'Overview', href: '/' },
      { label: 'Websites', href: '/websites' },
      { label: 'Automations', href: '/automations' },
      { label: 'Tasks', href: '/tasks' },
      { label: 'AI Agents' },
    ],
  },
  {
    label: 'Insights',
    items: [{ label: 'Research' }, { label: 'SEO & Analytics' }, { label: 'AI Usage' }],
  },
  {
    label: 'Operate',
    items: [
      { label: 'Approvals' },
      { label: 'Deployments' },
      { label: 'Integrations' },
      { label: 'Settings' },
    ],
  },
];

function NavLinks({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="space-y-6">
      {NAV_SECTIONS.map((section) => (
        <div key={section.label}>
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-[var(--muted)]">
            {section.label}
          </div>
          <ul className="space-y-1">
            {section.items.map((item) => {
              const active =
                item.href === '/'
                  ? pathname === '/'
                  : item.href
                    ? pathname.startsWith(item.href)
                    : false;
              const className = `block rounded-md px-3 py-1.5 text-sm ${
                active
                  ? 'bg-[var(--accent)]/15 text-[var(--text)]'
                  : item.href
                    ? 'text-[var(--muted)] hover:text-[var(--text)]'
                    : 'cursor-not-allowed text-[var(--muted)]/50'
              }`;
              return (
                <li key={item.label}>
                  {item.href ? (
                    <Link href={item.href} className={className} onClick={onNavigate}>
                      {item.label}
                    </Link>
                  ) : (
                    <span className={className} title="Coming in a later milestone">
                      {item.label}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, tenant, tenants, switchTenant, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  async function onLogout() {
    try {
      await logout();
    } catch {
      // The local session is cleared even if the server call fails.
    }
    router.replace('/login');
  }

  async function onSwitchTenant(tenantId: string) {
    if (!tenantId || tenantId === tenant?.id) return;
    setSwitchingTenant(true);
    setError(null);
    try {
      await switchTenant(tenantId);
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setSwitchingTenant(false);
    }
  }

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 border-r border-[var(--border)] bg-[var(--surface)] p-5 md:block">
        <div className="mb-8">
          <div className="text-sm font-semibold tracking-wide">AI Website Manager</div>
          <div className="text-xs text-[var(--muted)]">Local-first · M2 websites</div>
        </div>
        <NavLinks pathname={pathname} />
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/50"
            aria-hidden
            onClick={() => setMenuOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-64 overflow-y-auto border-r border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="mb-6 flex items-center justify-between gap-2">
              <div className="text-sm font-semibold tracking-wide">AI Website Manager</div>
              <button
                type="button"
                aria-label="Close navigation"
                className="rounded-md border border-[var(--border)] px-2 py-0.5 text-xs"
                onClick={() => setMenuOpen(false)}
              >
                Close
              </button>
            </div>
            <NavLinks pathname={pathname} onNavigate={() => setMenuOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between gap-4 border-b border-[var(--border)] px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              className="rounded-md border border-[var(--border)] px-2 py-1 text-sm md:hidden"
              onClick={() => setMenuOpen(true)}
            >
              ☰
            </button>
            <div className="text-sm font-medium">Dashboard</div>
          </div>
          <div className="flex items-center gap-3 text-xs text-[var(--muted)]">
            {tenants.length > 1 ? (
              <select
                aria-label="Active tenant"
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs"
                value={tenant?.id ?? ''}
                disabled={switchingTenant}
                onChange={(event) => void onSwitchTenant(event.target.value)}
              >
                {tenants.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.role}
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-full border border-[var(--border)] px-2 py-0.5">
                {tenant?.name ?? 'Local'} · {tenants[0]?.role ?? 'member'}
              </span>
            )}
            <span className="hidden sm:inline">{user?.email}</span>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="rounded-full border border-[var(--border)] px-2 py-0.5 hover:border-[var(--accent)]"
            >
              Sign out
            </button>
          </div>
        </header>
        {error && (
          <div
            role="alert"
            className="border-b border-red-500/30 bg-red-500/10 px-6 py-2 text-xs text-red-200"
          >
            {error}
          </div>
        )}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
