'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useCreateWebsite, useWebsites } from '@/lib/websites';
import {
  buttonClass,
  cardClass,
  formatWebsiteType,
  inputClass,
  WEBSITE_TYPE_OPTIONS,
} from '@/components/ui';
import { Pagination } from '@/components/pagination';

const PAGE_SIZE = 20;

export default function WebsitesPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [websiteType, setWebsiteType] = useState<string>('GENERAL');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const websites = useWebsites({ search: debouncedSearch, page, pageSize: PAGE_SIZE });
  const createWebsite = useCreateWebsite();
  const total = websites.data?.total ?? 0;

  async function onCreate(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await createWebsite.mutateAsync({ name, domain, websiteType });
      setName('');
      setDomain('');
      setShowForm(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to create the website');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Websites</h1>
          <p className="text-sm text-[var(--muted)]">Manage the websites connected to this tenant.</p>
        </div>
        {can('website.create') && (
          <button type="button" className={buttonClass} onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : 'New website'}
          </button>
        )}
      </div>

      {showForm && (
        <form onSubmit={onCreate} className={cardClass}>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="website-name">
                Name
              </label>
              <input
                id="website-name"
                required
                minLength={2}
                className={inputClass}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="website-domain">
                Domain
              </label>
              <input
                id="website-domain"
                required
                placeholder="example.com"
                className={inputClass}
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--muted)]" htmlFor="website-type">
                Type
              </label>
              <select
                id="website-type"
                className={inputClass}
                value={websiteType}
                onChange={(event) => setWebsiteType(event.target.value)}
              >
                {WEBSITE_TYPE_OPTIONS.map((type) => (
                  <option key={type} value={type}>
                    {formatWebsiteType(type)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {error && <p className="mt-3 text-xs text-red-300">{error}</p>}
          <div className="mt-3">
            <button type="submit" className={buttonClass} disabled={createWebsite.isPending}>
              {createWebsite.isPending ? 'Creating…' : 'Create website'}
            </button>
          </div>
        </form>
      )}

      <div className="flex items-center gap-2">
        <input
          className={`${inputClass} max-w-sm`}
          placeholder="Search by name or domain…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="overflow-hidden rounded-lg border border-[var(--border)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[var(--surface)] text-xs uppercase tracking-wider text-[var(--muted)]">
            <tr>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Domain</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Members</th>
            </tr>
          </thead>
          <tbody>
            {websites.isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--muted)]">
                  Loading…
                </td>
              </tr>
            )}
            {websites.isError && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-red-300">
                  Failed to load websites.
                </td>
              </tr>
            )}
            {websites.data?.items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--muted)]">
                  No websites yet. Create the first one to get started.
                </td>
              </tr>
            )}
            {websites.data?.items.map((website) => (
              <tr key={website.id} className="border-t border-[var(--border)]">
                <td className="px-4 py-3">
                  <Link href={`/websites/${website.id}`} className="hover:text-[var(--accent)]">
                    {website.name}
                  </Link>
                </td>
                <td className="px-4 py-3 text-[var(--muted)]">{website.domain}</td>
                <td className="px-4 py-3">{formatWebsiteType(website.websiteType)}</td>
                <td className="px-4 py-3">
                  <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs">
                    {website.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-[var(--muted)]">{website._count?.members ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {websites.data && (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={setPage}
          disabled={websites.isFetching}
          itemLabel="website"
        />
      )}
    </div>
  );
}
