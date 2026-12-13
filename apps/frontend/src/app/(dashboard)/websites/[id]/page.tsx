'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { describeError } from '@/lib/errors';
import {
  useAddWebsiteMember,
  useArchiveWebsite,
  useUpdateWebsiteSettings,
  useWebsite,
  useWebsiteMembers,
  useWebsiteOverview,
} from '@/lib/websites';
import {
  buttonClass,
  cardClass,
  formatWebsiteType,
  inputClass,
  secondaryButtonClass,
} from '@/components/ui';
import { SynchronizationPanel } from '@/components/synchronization-panel';
import { SourceCodePanel } from '@/components/source-code-panel';
import { AutomationsPanel } from '@/components/automations-panel';
import { TasksPanel } from '@/components/tasks-panel';
import { InlineError } from '@/components/task-ui';

const TABS = [
  'Overview',
  'Settings',
  'Members',
  'Source Code',
  'Synchronization',
  'SEO',
  'Analytics',
  'UI Audit',
  'Products',
  'Automations',
  'Tasks',
  'Agents',
  'Deployment',
] as const;

type Tab = (typeof TABS)[number];

const PLACEHOLDER_MILESTONES: Partial<Record<Tab, string>> = {
  SEO: 'M6',
  Analytics: 'M7',
  'UI Audit': 'M8',
  Products: 'M9',
  Agents: 'M5',
  Deployment: 'M10',
};

export default function WebsiteDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('Overview');
  const [timezone, setTimezone] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState('VIEWER');
  const [notice, setNotice] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const website = useWebsite(id);
  const overview = useWebsiteOverview(id);
  const members = useWebsiteMembers(id);
  const updateSettings = useUpdateWebsiteSettings(id);
  const addMember = useAddWebsiteMember(id);
  const archiveWebsite = useArchiveWebsite();

  // Drop unsaved edits when leaving the Settings tab so stale values cannot be saved later.
  useEffect(() => {
    setTimezone(null);
    setLanguage(null);
  }, [tab]);

  if (website.isLoading) {
    return <div className="text-sm text-[var(--muted)]">Loading website…</div>;
  }
  if (website.isError || !website.data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-300">Website not found or you do not have access.</p>
        <Link href="/websites" className="text-sm text-[var(--accent)]">
          Back to websites
        </Link>
      </div>
    );
  }

  const data = website.data;
  const settings = data.settings;
  const timezoneValue = timezone ?? settings?.timezone ?? 'Asia/Dhaka';
  const languageValue = language ?? settings?.preferredLanguage ?? 'en';

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    try {
      await updateSettings.mutateAsync({
        timezone: timezoneValue,
        preferredLanguage: languageValue,
      });
      setNotice('Settings saved.');
    } catch (caught) {
      setNotice(describeError(caught));
    }
  }

  async function onAddMember(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    try {
      await addMember.mutateAsync({ email: memberEmail, role: memberRole });
      setMemberEmail('');
      setNotice('Member added.');
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : 'Unable to add member');
    }
  }

  async function onArchive() {
    if (!window.confirm(`Archive "${data.name}"? It will be hidden from the dashboard.`)) return;
    setArchiveError(null);
    try {
      await archiveWebsite.mutateAsync(data.id);
      window.location.href = '/websites';
    } catch (caught) {
      setArchiveError(describeError(caught));
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/websites" className="text-xs text-[var(--muted)] hover:text-[var(--accent)]">
            ← Websites
          </Link>
          <h1 className="text-xl font-semibold">{data.name}</h1>
          <p className="text-sm text-[var(--muted)]">
            {data.domain} · {formatWebsiteType(data.websiteType)} · {data.status}
          </p>
        </div>
        {can('website.delete') && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void onArchive()}
            disabled={archiveWebsite.isPending}
          >
            Archive
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[var(--border)] pb-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`rounded-md px-3 py-1.5 text-sm ${
              tab === item
                ? 'bg-[var(--accent)]/15 text-[var(--text)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
          {notice}
        </div>
      )}
      {archiveError && <InlineError>{archiveError}</InlineError>}

      {tab === 'Overview' && (
        <div className="space-y-4">
          {overview.isError && (
            <InlineError>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Failed to load the website overview.</span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => void overview.refetch()}
                >
                  Retry
                </button>
              </div>
            </InlineError>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'Active tasks',
                value: overview.isLoading ? '…' : (overview.data?.stats.tasks.active ?? 0),
              },
              {
                label: 'Open findings',
                value: overview.isLoading ? '…' : (overview.data?.stats.findings.open ?? 0),
              },
              {
                label: 'Pending approvals',
                value: overview.isLoading ? '…' : (overview.data?.stats.pendingApprovals ?? 0),
              },
              {
                label: 'AI usage (month)',
                value: overview.isLoading
                  ? '…'
                  : `$${(overview.data?.stats.usage.monthCostUsd ?? 0).toFixed(2)}`,
              },
            ].map((stat) => (
              <div key={stat.label} className={cardClass}>
                <div className="text-xs uppercase tracking-widest text-[var(--muted)]">
                  {stat.label}
                </div>
                <div className="mt-1 text-2xl font-semibold">{stat.value}</div>
              </div>
            ))}
          </div>

          <div className={cardClass}>
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">
              Capabilities
            </div>
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {overview.data &&
                Object.entries(overview.data.capabilities).map(([key, enabled]) => (
                  <span
                    key={key}
                    className={`rounded-full border px-2 py-0.5 ${
                      enabled
                        ? 'border-emerald-500/40 text-emerald-300'
                        : 'border-[var(--border)] text-[var(--muted)] line-through'
                    }`}
                  >
                    {key.replace('supports', '')}
                  </span>
                ))}
              {overview.isLoading && <span className="text-[var(--muted)]">Loading…</span>}
            </div>
          </div>
        </div>
      )}

      {tab === 'Settings' && (
        <form onSubmit={saveSettings} className={cardClass}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="tz">
                Timezone
              </label>
              <input
                id="tz"
                className={inputClass}
                value={timezoneValue}
                onChange={(event) => setTimezone(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="lang">
                Preferred language
              </label>
              <input
                id="lang"
                className={inputClass}
                value={languageValue}
                onChange={(event) => setLanguage(event.target.value)}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button type="submit" className={buttonClass} disabled={updateSettings.isPending}>
              {updateSettings.isPending ? 'Saving…' : 'Save settings'}
            </button>
            <span className="text-xs text-[var(--muted)]">
              Automation policy: {JSON.stringify(settings?.automationPolicy ?? {})}
            </span>
          </div>
        </form>
      )}

      {tab === 'Members' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-lg border border-[var(--border)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                </tr>
              </thead>
              <tbody>
                {members.data?.map((member) => (
                  <tr key={member.id} className="border-t border-[var(--border)]">
                    <td className="px-4 py-3">{member.user.name}</td>
                    <td className="px-4 py-3 text-[var(--muted)]">{member.user.email}</td>
                    <td className="px-4 py-3">{member.role}</td>
                  </tr>
                ))}
                {members.data?.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-4 py-6 text-center text-[var(--muted)]">
                      No members.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {can('website.members.manage') && (
            <form onSubmit={onAddMember} className={cardClass}>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="member-email">
                    Email of an existing tenant member
                  </label>
                  <input
                    id="member-email"
                    type="email"
                    required
                    className={inputClass}
                    value={memberEmail}
                    onChange={(event) => setMemberEmail(event.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="member-role">
                    Role
                  </label>
                  <select
                    id="member-role"
                    className={inputClass}
                    value={memberRole}
                    onChange={(event) => setMemberRole(event.target.value)}
                  >
                    <option value="VIEWER">Viewer</option>
                    <option value="EDITOR">Editor</option>
                    <option value="OWNER">Owner</option>
                  </select>
                </div>
              </div>
              <button type="submit" className={`${buttonClass} mt-3`} disabled={addMember.isPending}>
                {addMember.isPending ? 'Adding…' : 'Add member'}
              </button>
            </form>
          )}
        </div>
      )}

      {tab === 'Source Code' && <SourceCodePanel websiteId={data.id} />}

      {tab === 'Synchronization' && <SynchronizationPanel websiteId={data.id} />}

      {tab === 'Automations' && <AutomationsPanel websiteId={data.id} />}

      {tab === 'Tasks' && <TasksPanel websiteId={data.id} />}

      {tab !== 'Overview' &&
        tab !== 'Settings' &&
        tab !== 'Members' &&
        tab !== 'Source Code' &&
        tab !== 'Synchronization' &&
        tab !== 'Automations' &&
        tab !== 'Tasks' && (
        <div className={`${cardClass} text-sm text-[var(--muted)]`}>
          The <span className="text-[var(--text)]">{tab}</span> tab arrives with milestone{' '}
          {PLACEHOLDER_MILESTONES[tab] ?? 'a later milestone'}.
        </div>
      )}
    </div>
  );
}
