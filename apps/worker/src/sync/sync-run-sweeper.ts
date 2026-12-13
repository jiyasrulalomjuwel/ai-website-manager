import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { TERMINAL_TASK_STATUSES } from '@aiwm/task-engine';
import { WORKER_PROFILE_SET, type WorkerProfile } from '../config/worker-profiles.js';
import { PrismaService } from '../database/prisma.service.js';

export const DEFAULT_STALE_SYNC_MS = 2 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export interface SweeperSyncRun {
  id: string;
  status: string;
  taskRun: { executionStatus: string } | null;
}

export interface SweeperPrisma {
  syncRun: {
    findMany(args: Record<string, unknown>): Promise<SweeperSyncRun[]>;
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
}

export interface SweepOptions {
  now?: Date;
  staleAfterMs?: number;
}

export interface SweepResult {
  failed: number;
  cancelled: number;
}

/**
 * Marks abandoned SyncRuns terminal. A run is stale when it is still
 * PENDING/RUNNING after the threshold, or when its linked TaskRun already
 * reached a terminal state. Cancelled TaskRuns cancel their SyncRun.
 */
export async function sweepStaleSyncRuns(
  prisma: SweeperPrisma,
  options: SweepOptions = {},
): Promise<SweepResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - (options.staleAfterMs ?? DEFAULT_STALE_SYNC_MS));

  const runs = await prisma.syncRun.findMany({
    where: {
      status: { in: ['PENDING', 'RUNNING'] },
      OR: [
        { startedAt: { lt: cutoff } },
        { taskRun: { is: { executionStatus: { in: [...TERMINAL_TASK_STATUSES] } } } },
      ],
    },
    select: { id: true, status: true, taskRun: { select: { executionStatus: true } } },
  });

  let failed = 0;
  let cancelled = 0;
  for (const run of runs) {
    if (run.taskRun?.executionStatus === 'CANCELLED') {
      const result = await prisma.syncRun.updateMany({
        where: { id: run.id, status: { in: ['PENDING', 'RUNNING'] } },
        data: { status: 'CANCELLED', finishedAt: now },
      });
      cancelled += result.count;
    } else {
      const result = await prisma.syncRun.updateMany({
        where: { id: run.id, status: { in: ['PENDING', 'RUNNING'] } },
        data: {
          status: 'FAILED',
          finishedAt: now,
          error: {
            code: 'STALE_SYNC_RUN',
            message: 'Sync run was abandoned (worker stopped or timed out)',
          },
        },
      });
      failed += result.count;
    }
  }
  return { failed, cancelled };
}

@Injectable()
export class SyncRunSweeperService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SyncRunSweeperService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKER_PROFILE_SET) private readonly profiles: WorkerProfile[],
  ) {}

  onModuleInit(): void {
    if (!this.profiles.includes('scheduler') && !this.profiles.includes('sync')) return;
    this.timer = setInterval(() => {
      void this.sweep();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref?.();
    void this.sweep();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    try {
      const result = await sweepStaleSyncRuns(this.prisma as unknown as SweeperPrisma);
      if (result.failed > 0 || result.cancelled > 0) {
        this.logger.warn(
          `Swept stale sync runs: ${result.failed} failed, ${result.cancelled} cancelled`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Sync run sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
