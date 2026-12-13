import { describe, expect, it } from 'vitest';
import {
  sweepStaleSyncRuns,
  type SweeperPrisma,
  type SweeperSyncRun,
} from '../src/sync/sync-run-sweeper.js';

interface Update {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

function createFakePrisma(runs: SweeperSyncRun[]) {
  const updates: Update[] = [];
  const prisma: SweeperPrisma = {
    syncRun: {
      async findMany() {
        return runs;
      },
      async updateMany({ where, data }) {
        updates.push({ where, data });
        return { count: 1 };
      },
    },
  };
  return { prisma, updates };
}

describe('sweepStaleSyncRuns', () => {
  const now = new Date('2026-01-01T12:00:00Z');

  it('fails stale runs whose task run is not cancelled', async () => {
    const { prisma, updates } = createFakePrisma([
      { id: 'sync-1', status: 'RUNNING', taskRun: { executionStatus: 'RUNNING' } },
      { id: 'sync-2', status: 'PENDING', taskRun: null },
    ]);

    const result = await sweepStaleSyncRuns(prisma, { now });

    expect(result).toEqual({ failed: 2, cancelled: 0 });
    expect(updates.every((update) => update.data.status === 'FAILED')).toBe(true);
    expect(updates[0]?.data).toMatchObject({ error: { code: 'STALE_SYNC_RUN' } });
  });

  it('cancels runs whose task run was cancelled', async () => {
    const { prisma, updates } = createFakePrisma([
      { id: 'sync-1', status: 'RUNNING', taskRun: { executionStatus: 'CANCELLED' } },
    ]);

    const result = await sweepStaleSyncRuns(prisma, { now });

    expect(result).toEqual({ failed: 0, cancelled: 1 });
    expect(updates[0]?.data).toMatchObject({ status: 'CANCELLED' });
  });

  it('guards updates on the run id and active status', async () => {
    const { prisma, updates } = createFakePrisma([
      { id: 'sync-1', status: 'RUNNING', taskRun: null },
    ]);

    await sweepStaleSyncRuns(prisma, { now, staleAfterMs: 60_000 });

    expect(updates[0]?.where).toMatchObject({
      id: 'sync-1',
      status: { in: ['PENDING', 'RUNNING'] },
    });
  });
});
