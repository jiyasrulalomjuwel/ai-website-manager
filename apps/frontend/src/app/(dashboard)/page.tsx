import { BackendHealth } from '@/components/backend-health';

const CARDS = [
  { title: 'Websites', value: '0', hint: 'No websites yet' },
  { title: 'Active tasks', value: '0', hint: 'Queue idle' },
  { title: 'Open findings', value: '0', hint: 'No audits yet' },
  { title: 'AI usage (month)', value: '$0.00', hint: 'No model calls' },
];

export default function HomePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Overview</h1>
        <p className="text-sm text-[var(--muted)]">
          M1 milestone: authentication, tenants, roles and permissions are wired up.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {CARDS.map((card) => (
          <div
            key={card.title}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="text-xs uppercase tracking-widest text-[var(--muted)]">{card.title}</div>
            <div className="mt-1 text-2xl font-semibold">{card.value}</div>
            <div className="text-xs text-[var(--muted)]">{card.hint}</div>
          </div>
        ))}
      </div>

      <BackendHealth />

      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]">
        Next milestone: M2 website management. The sidebar will activate as each module lands.
      </div>
    </div>
  );
}
