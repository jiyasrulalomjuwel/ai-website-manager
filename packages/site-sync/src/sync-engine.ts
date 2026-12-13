import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { posix } from 'node:path';
import type { Prisma, SyncFileRecord } from '@aiwm/database';
import type { RemoteConnector } from '@aiwm/remote-connectors';
import { createExclusionMatcher } from './exclusions.js';
import { GitManager } from './git.js';
import {
  pathExists,
  sha256File,
  sha256Text,
  WorkspaceManager,
} from './workspace.js';
import {
  DEFAULT_SYNC_LIMITS,
  SyncCancelledError,
  SyncLimitError,
  type SyncEngineDeps,
  type SyncLimits,
  type SyncRunStats,
} from './types.js';

interface ManifestEntry {
  relativePath: string;
  size: number;
  mtimeMs: number;
}

interface ProcessedFile {
  record: Omit<Prisma.SyncFileRecordCreateManyInput, 'snapshotId'>;
  downloaded: boolean;
  unchanged: boolean;
  conflict: boolean;
  skipped: boolean;
  failed: boolean;
  bytes: number;
}

const NON_BASELINE_STATUSES = new Set(['SKIPPED', 'ERROR', 'DELETED']);

/** Failures that mean the connection/run itself is unusable, not just one file. */
const CONNECTION_ERROR_CODES = new Set([
  'AUTH_FAILED',
  'HOST_KEY_MISMATCH',
  'ROOT_NOT_FOUND',
  'TCP_TIMEOUT',
  'DNS_FAILURE',
]);

function outcome(
  record: ProcessedFile['record'],
  flags: Partial<Omit<ProcessedFile, 'record'>> = {},
): ProcessedFile {
  return {
    record,
    downloaded: false,
    unchanged: false,
    conflict: false,
    skipped: false,
    failed: false,
    bytes: 0,
    ...flags,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isFatalSyncError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof SyncLimitError || error instanceof SyncCancelledError) return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && CONNECTION_ERROR_CODES.has(code);
}

function relativeRemotePath(root: string, full: string): string {
  const normalizedRoot = root.replace(/\/+$/, '') || '/';
  const normalizedFull = full.replace(/\/{2,}/g, '/');
  if (normalizedRoot === '.') return normalizedFull.replace(/^\.\//, '');
  if (normalizedRoot === '/') return normalizedFull.replace(/^\//, '');
  if (normalizedFull === normalizedRoot) return '';
  if (normalizedFull.startsWith(`${normalizedRoot}/`)) {
    return normalizedFull.slice(normalizedRoot.length + 1);
  }
  return posix.relative(normalizedRoot, normalizedFull);
}

function joinRemote(root: string, relativePath: string): string {
  const normalizedRoot = root.replace(/\/+$/, '');
  if (root === '.') return relativePath;
  return `${normalizedRoot}/${relativePath}`;
}

function assertSafeRelative(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`Unsafe remote path: ${relativePath}`);
  }
  return normalized;
}

/**
 * Runs `fn` over `items` with bounded concurrency. After the first failure no
 * new work is scheduled, every in-flight worker is awaited, and only then is
 * the first error rethrown. An external signal stops scheduling new work too.
 */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let firstError: unknown;
  let stopped = false;

  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (!stopped && !signal?.aborted) {
        const index = next++;
        if (index >= items.length) return;
        try {
          results[index] = await fn(items[index]!, index);
        } catch (error) {
          if (firstError === undefined) firstError = error;
          stopped = true;
          return;
        }
      }
    },
  );

  await Promise.all(workers);
  if (firstError !== undefined) throw firstError;
  if (signal?.aborted) throw new SyncCancelledError();
  return results;
}

function policyExcludes(policy: unknown): string[] {
  if (policy && typeof policy === 'object' && !Array.isArray(policy)) {
    const value = (policy as Record<string, unknown>).syncExcludes;
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

/**
 * Remote-to-local synchronization engine.
 * Claims one SyncRun row, builds a remote manifest, diffs it against the last
 * completed snapshot, downloads safe changes, records conflicts, and commits
 * the workspace to Git. It never writes to the remote server.
 */
export class SyncEngine {
  private readonly limits: SyncLimits;
  private readonly workspace: WorkspaceManager;
  private readonly git = new GitManager();

  constructor(private readonly deps: SyncEngineDeps) {
    this.limits = { ...DEFAULT_SYNC_LIMITS, ...deps.limits };
    this.workspace = new WorkspaceManager(deps.workspaceRoot);
  }

  async run(syncRunId: string, options: { signal?: AbortSignal } = {}): Promise<SyncRunStats> {
    const signal = options.signal;
    const startedAt = Date.now();
    const run = await this.deps.prisma.syncRun.findUnique({
      where: { id: syncRunId },
      include: { website: { include: { settings: true } } },
    });
    if (!run) throw new Error(`Sync run not found: ${syncRunId}`);
    if (signal?.aborted) throw new SyncCancelledError();

    await this.deps.prisma.syncRun.update({
      where: { id: run.id },
      data: { status: 'RUNNING', startedAt: new Date() },
    });

    const stats: SyncRunStats = {
      scanned: 0,
      downloaded: 0,
      unchanged: 0,
      skipped: 0,
      conflicts: 0,
      deleted: 0,
      errors: 0,
      bytes: 0,
      durationMs: 0,
      commitHash: null,
    };

    const connector = this.deps.connectorFactory(this.deps.connectorConfig);
    let snapshotId: string | null = null;

    try {
      // If the workspace/Git baseline was deleted out-of-band, ignore the
      // previous snapshot and re-import everything instead of trusting it.
      const repoDir = this.workspace.paths(run.websiteId).repo;
      const repoExisted = await pathExists(path.join(repoDir, '.git'));
      const paths = await this.workspace.ensure(run.websiteId);
      await this.workspace.cleanTmp(run.websiteId);

      const workspaceUsage = await this.workspace.usageBytes(run.websiteId);
      const maxWorkspaceBytes = this.deps.maxWorkspaceBytes;
      if (maxWorkspaceBytes !== undefined && workspaceUsage > BigInt(maxWorkspaceBytes)) {
        throw new SyncLimitError(
          `Workspace uses ${workspaceUsage} bytes, exceeding the ${maxWorkspaceBytes} byte limit`,
        );
      }

      await connector.connect();
      await connector.testPermissions();

      const matcher = createExclusionMatcher([
        ...(this.deps.userExcludes ?? []),
        ...policyExcludes(run.website.settings?.automationPolicy),
      ]);

      const previous = repoExisted
        ? await this.deps.prisma.syncSnapshot.findFirst({
            where: { websiteId: run.websiteId, syncStatus: 'COMPLETED' },
            orderBy: { createdAt: 'desc' },
            include: { files: true },
          })
        : null;
      const previousFiles = new Map<string, SyncFileRecord>(
        (previous?.files ?? []).map((file) => [file.relativePath, file]),
      );

      const root = this.deps.connectorConfig.remoteRootPath;
      const manifest: ManifestEntry[] = [];
      const manifestRecords: Array<Omit<Prisma.SyncFileRecordCreateManyInput, 'snapshotId'>> = [];
      let manifestBytes = 0;

      for await (const entry of connector.list(root)) {
        if (signal?.aborted) throw new SyncCancelledError();
        if (entry.type === 'dir') continue;

        let relativePath: string;
        try {
          relativePath = assertSafeRelative(relativeRemotePath(root, entry.path));
          this.workspace.resolve(run.websiteId, relativePath);
        } catch {
          stats.skipped += 1;
          manifestRecords.push({
            relativePath: entry.path,
            syncStatus: 'SKIPPED',
            error: 'UNSAFE_PATH',
          });
          continue;
        }

        if (matcher.ignores(relativePath)) continue;

        const baseRecord = {
          relativePath,
          remoteModifiedAt: new Date(entry.mtime),
          remoteSize: BigInt(entry.size),
        };

        if (entry.type === 'symlink') {
          stats.skipped += 1;
          manifestRecords.push({ ...baseRecord, syncStatus: 'SKIPPED', error: 'SYMLINK' });
          continue;
        }
        if (entry.size > this.limits.maxFileBytes) {
          stats.skipped += 1;
          manifestRecords.push({
            ...baseRecord,
            syncStatus: 'SKIPPED',
            error: `FILE_TOO_LARGE:${entry.size}`,
          });
          continue;
        }
        if (
          manifest.length >= this.limits.maxFiles ||
          manifestBytes + entry.size > this.limits.maxTotalBytes
        ) {
          throw new SyncLimitError(
            `Remote tree exceeds sync limits (${this.limits.maxFiles} files / ${this.limits.maxTotalBytes} bytes)`,
          );
        }
        manifest.push({ relativePath, size: entry.size, mtimeMs: entry.mtime.getTime() });
        manifestBytes += entry.size;
      }

      if (
        maxWorkspaceBytes !== undefined &&
        workspaceUsage + BigInt(manifestBytes) > BigInt(maxWorkspaceBytes)
      ) {
        throw new SyncLimitError(
          `Workspace would exceed the ${maxWorkspaceBytes} byte limit (${workspaceUsage} used + ${manifestBytes} incoming)`,
        );
      }

      stats.scanned = manifest.length;
      manifest.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
      const snapshotHash = sha256Text(
        JSON.stringify(manifest.map((item) => [item.relativePath, item.size, item.mtimeMs])),
      );

      const snapshot = await this.deps.prisma.syncSnapshot.create({
        data: {
          websiteId: run.websiteId,
          snapshotHash,
          syncDirection: 'REMOTE_TO_LOCAL',
          syncStatus: 'RUNNING',
          totalFiles: manifest.length,
        },
      });
      snapshotId = snapshot.id;
      await this.deps.prisma.syncRun.update({
        where: { id: run.id },
        data: { snapshotId: snapshot.id },
      });

      let downloadedBytes = 0;
      const downloadedAt = Date.now();

      type FetchResult =
        | { skipped: false; temp: string; checksum: string; bytes: number }
        | { skipped: true; reason: string };

      /**
       * Downloads into the workspace tmp directory (never next to the target,
       * so real files named `*.part`/`*.incoming` can never collide), verifies
       * the actual size against the listing (one retry), enforces per-file and
       * cumulative byte limits, and returns the temp path for the caller.
       */
      const fetchToTemp = async (entry: ManifestEntry): Promise<FetchResult> => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const temp = path.join(paths.tmp, `${randomUUID()}.part`);
          try {
            await connector.download(joinRemote(root, entry.relativePath), temp);
            const info = await stat(temp);
            // Count every downloaded byte, including attempts that are later
            // discarded, so a server lying about sizes cannot blow the limit.
            downloadedBytes += info.size;
            if (downloadedBytes > this.limits.maxTotalBytes) {
              await rm(temp, { force: true });
              throw new SyncLimitError(
                `Downloaded data exceeds the ${this.limits.maxTotalBytes} byte limit`,
              );
            }
            if (info.size > this.limits.maxFileBytes) {
              await rm(temp, { force: true });
              return { skipped: true, reason: `FILE_TOO_LARGE:${info.size}` };
            }
            if (info.size !== entry.size) {
              await rm(temp, { force: true });
              if (attempt === 0) continue;
              throw new Error(
                `DOWNLOAD_SIZE_MISMATCH: expected ${entry.size} bytes, got ${info.size}`,
              );
            }
            const checksum = await sha256File(temp);
            return { skipped: false, temp, checksum, bytes: info.size };
          } catch (error) {
            await rm(temp, { force: true }).catch(() => undefined);
            throw error;
          }
        }
        throw new Error('Download retry loop exhausted');
      };

      const downloadTo = async (entry: ManifestEntry, target: string): Promise<FetchResult> => {
        const fetched = await fetchToTemp(entry);
        if (fetched.skipped) return fetched;
        await mkdir(path.dirname(target), { recursive: true });
        await rename(fetched.temp, target);
        return fetched;
      };

      const conflictCopy = async (temp: string, localAbs: string): Promise<void> => {
        const target = `${localAbs}.remote-conflict-${downloadedAt}`;
        await mkdir(path.dirname(target), { recursive: true });
        await rename(temp, target);
      };

      const processEntry = async (entry: ManifestEntry): Promise<ProcessedFile> => {
        const previousRecord = previousFiles.get(entry.relativePath);
        const localAbs = this.workspace.resolve(run.websiteId, entry.relativePath);
        const localExists = await pathExists(localAbs);
        const localChecksum = localExists ? await sha256File(localAbs) : null;
        const remoteModifiedAt = new Date(entry.mtimeMs);
        const baseRecord = {
          relativePath: entry.relativePath,
          remoteModifiedAt,
          remoteSize: BigInt(entry.size),
        };
        const skipped = (reason: string): ProcessedFile =>
          outcome({ ...baseRecord, syncStatus: 'SKIPPED', error: reason }, { skipped: true });
        const remoteUnchanged =
          Number(previousRecord?.remoteSize ?? -1n) === entry.size &&
          previousRecord?.remoteModifiedAt?.getTime() === entry.mtimeMs;

        // A user resolution from the previous snapshot wins once.
        if (previousRecord?.resolution === 'KEEP_LOCAL') {
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'UNCHANGED',
              localChecksum,
              remoteChecksum: previousRecord.remoteChecksum,
              error: 'RESOLVED_KEEP_LOCAL',
            },
            { unchanged: true },
          );
        }
        if (previousRecord?.resolution === 'KEEP_REMOTE') {
          const fetched = await downloadTo(entry, localAbs);
          if (fetched.skipped) return skipped(fetched.reason);
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'DOWNLOADED',
              localChecksum: fetched.checksum,
              remoteChecksum: fetched.checksum,
            },
            { downloaded: true, bytes: fetched.bytes },
          );
        }

        // An unresolved conflict is carried forward until the user resolves it.
        // The local file is never overwritten or deleted in this state.
        if (previousRecord?.syncStatus === 'CONFLICT') {
          if (remoteUnchanged) {
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'CONFLICT',
                localChecksum,
                remoteChecksum: previousRecord.remoteChecksum,
                error: 'UNRESOLVED_CONFLICT',
              },
              { conflict: true },
            );
          }
          const fetched = await fetchToTemp(entry);
          if (fetched.skipped) {
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'CONFLICT',
                localChecksum,
                remoteChecksum: previousRecord.remoteChecksum,
                error: `UNRESOLVED_CONFLICT; newer remote copy skipped (${fetched.reason})`,
              },
              { conflict: true },
            );
          }
          if (!localExists) {
            await mkdir(path.dirname(localAbs), { recursive: true });
            await rename(fetched.temp, localAbs);
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'MODIFIED',
                localChecksum: fetched.checksum,
                remoteChecksum: fetched.checksum,
                error: 'Restored missing local file during unresolved conflict',
              },
              { downloaded: true, bytes: fetched.bytes },
            );
          }
          if (fetched.checksum === localChecksum) {
            await rm(fetched.temp, { force: true });
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'UNCHANGED',
                localChecksum,
                remoteChecksum: fetched.checksum,
                error: 'CONFLICT_CONTENT_MATCH',
              },
              { unchanged: true },
            );
          }
          await conflictCopy(fetched.temp, localAbs);
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'CONFLICT',
              localChecksum,
              remoteChecksum: fetched.checksum,
              error: 'UNRESOLVED_CONFLICT; newer remote copy saved',
            },
            { conflict: true },
          );
        }

        if (!previousRecord) {
          if (!localExists) {
            const fetched = await downloadTo(entry, localAbs);
            if (fetched.skipped) return skipped(fetched.reason);
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'DOWNLOADED',
                localChecksum: fetched.checksum,
                remoteChecksum: fetched.checksum,
              },
              { downloaded: true, bytes: fetched.bytes },
            );
          }
          // Untracked local file: adopt if identical, otherwise never overwrite.
          const fetched = await fetchToTemp(entry);
          if (fetched.skipped) return skipped(fetched.reason);
          if (fetched.checksum === localChecksum) {
            await rm(fetched.temp, { force: true });
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'UNCHANGED',
                localChecksum,
                remoteChecksum: fetched.checksum,
              },
              { unchanged: true },
            );
          }
          await conflictCopy(fetched.temp, localAbs);
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'CONFLICT',
              localChecksum,
              remoteChecksum: fetched.checksum,
              error: 'Untracked local file differs from remote; remote copy saved',
            },
            { conflict: true },
          );
        }

        if (remoteUnchanged) {
          if (!localExists) {
            const fetched = await downloadTo(entry, localAbs);
            if (fetched.skipped) return skipped(fetched.reason);
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'MODIFIED',
                localChecksum: fetched.checksum,
                remoteChecksum: fetched.checksum,
                error: 'Restored missing local file',
              },
              { downloaded: true, bytes: fetched.bytes },
            );
          }
          if (localChecksum !== previousRecord.localChecksum) {
            // Local diverged from the baseline while the remote stayed put.
            // Record it as a conflict so the local edit is never silently
            // adopted as the baseline (and later overwritten).
            return outcome(
              {
                ...baseRecord,
                syncStatus: 'CONFLICT',
                localChecksum,
                remoteChecksum: previousRecord.remoteChecksum,
                error: 'Local file changed since last sync; remote unchanged',
              },
              { conflict: true },
            );
          }
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'UNCHANGED',
              localChecksum,
              remoteChecksum: previousRecord.remoteChecksum,
            },
            { unchanged: true },
          );
        }

        // Remote metadata changed: download to a temp path and compare content.
        const fetched = await fetchToTemp(entry);
        if (fetched.skipped) return skipped(fetched.reason);
        const incomingChecksum = fetched.checksum;

        // Crash recovery: the local file already contains the incoming content
        // (previous run downloaded it but never recorded the snapshot).
        if (localExists && incomingChecksum === localChecksum) {
          await rm(fetched.temp, { force: true });
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'UNCHANGED',
              localChecksum,
              remoteChecksum: incomingChecksum,
              error: 'REMOTE_ALREADY_APPLIED',
            },
            { unchanged: true },
          );
        }

        if (incomingChecksum === previousRecord.localChecksum && localExists) {
          await rm(fetched.temp, { force: true });
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'UNCHANGED',
              localChecksum: previousRecord.localChecksum,
              remoteChecksum: incomingChecksum,
            },
            { unchanged: true },
          );
        }

        if (!localExists) {
          await mkdir(path.dirname(localAbs), { recursive: true });
          await rename(fetched.temp, localAbs);
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'MODIFIED',
              localChecksum: incomingChecksum,
              remoteChecksum: incomingChecksum,
              error: 'Restored missing local file',
            },
            { downloaded: true, bytes: fetched.bytes },
          );
        }

        const localChanged =
          previousRecord.localChecksum === null ||
          localChecksum !== previousRecord.localChecksum;

        if (localChanged) {
          await conflictCopy(fetched.temp, localAbs);
          return outcome(
            {
              ...baseRecord,
              syncStatus: 'CONFLICT',
              localChecksum,
              remoteChecksum: incomingChecksum,
              error: 'Both remote and local changed; remote copy saved',
            },
            { conflict: true },
          );
        }

        await mkdir(path.dirname(localAbs), { recursive: true });
        await rename(fetched.temp, localAbs);
        return outcome(
          {
            ...baseRecord,
            syncStatus: 'MODIFIED',
            localChecksum: incomingChecksum,
            remoteChecksum: incomingChecksum,
          },
          { downloaded: true, bytes: fetched.bytes },
        );
      };

      const processed = await mapLimit(
        manifest,
        this.limits.downloadConcurrency,
        async (entry): Promise<ProcessedFile> => {
          try {
            return await processEntry(entry);
          } catch (error) {
            if (isFatalSyncError(error, signal)) throw error;
            return outcome(
              {
                relativePath: entry.relativePath,
                remoteModifiedAt: new Date(entry.mtimeMs),
                remoteSize: BigInt(entry.size),
                syncStatus: 'ERROR',
                error: errorMessage(error),
              },
              { failed: true },
            );
          }
        },
        signal,
      );

      const records: Prisma.SyncFileRecordCreateManyInput[] = [];
      for (const record of manifestRecords) records.push({ snapshotId: snapshot.id, ...record });
      for (const item of processed) {
        records.push({ snapshotId: snapshot.id, ...item.record });
        if (item.failed) stats.errors += 1;
        else if (item.downloaded) {
          stats.downloaded += 1;
          stats.bytes += item.bytes;
        } else if (item.unchanged) stats.unchanged += 1;
        else if (item.conflict) stats.conflicts += 1;
        else if (item.skipped) stats.skipped += 1;
      }

      if (signal?.aborted) throw new SyncCancelledError();

      // Files present in the previous snapshot but gone remotely.
      const currentPaths = new Set(manifest.map((entry) => entry.relativePath));
      for (const [relativePath, previousRecord] of previousFiles) {
        if (currentPaths.has(relativePath)) continue;
        if (NON_BASELINE_STATUSES.has(previousRecord.syncStatus)) continue;
        try {
          const localAbs = this.workspace.resolve(run.websiteId, relativePath);
          const localExists = await pathExists(localAbs);
          const baseRecord = {
            relativePath,
            remoteModifiedAt: null,
            remoteSize: null,
          };

          if (!localExists) {
            records.push({
              snapshotId: snapshot.id,
              ...baseRecord,
              syncStatus: 'DELETED',
              localChecksum: null,
            });
            stats.deleted += 1;
            continue;
          }

          const localChecksum = await sha256File(localAbs);

          // Unresolved conflicts survive a remote deletion: keep the local file.
          if (previousRecord.syncStatus === 'CONFLICT' && !previousRecord.resolution) {
            records.push({
              snapshotId: snapshot.id,
              ...baseRecord,
              syncStatus: 'CONFLICT',
              localChecksum,
              error: 'Remote deleted while conflict unresolved; local copy kept',
            });
            stats.conflicts += 1;
            continue;
          }

          const locallyUnchanged =
            previousRecord.localChecksum !== null &&
            localChecksum === previousRecord.localChecksum;

          if (previousRecord.resolution === 'KEEP_LOCAL') {
            records.push({
              snapshotId: snapshot.id,
              ...baseRecord,
              syncStatus: 'UNCHANGED',
              localChecksum,
              error: 'RESOLVED_KEEP_LOCAL',
            });
            stats.unchanged += 1;
          } else if (locallyUnchanged || previousRecord.resolution === 'KEEP_REMOTE') {
            await rm(localAbs, { force: true });
            records.push({
              snapshotId: snapshot.id,
              ...baseRecord,
              syncStatus: 'DELETED',
              localChecksum: null,
            });
            stats.deleted += 1;
          } else {
            records.push({
              snapshotId: snapshot.id,
              ...baseRecord,
              syncStatus: 'CONFLICT',
              localChecksum,
              error: 'Remote deleted but local file changed; local copy kept',
            });
            stats.conflicts += 1;
          }
        } catch (error) {
          if (isFatalSyncError(error, signal)) throw error;
          records.push({
            snapshotId: snapshot.id,
            relativePath,
            syncStatus: 'ERROR',
            error: errorMessage(error),
          });
          stats.errors += 1;
        }
      }

      for (let index = 0; index < records.length; index += 500) {
        await this.deps.prisma.syncFileRecord.createMany({
          data: records.slice(index, index + 500),
        });
      }

      if (signal?.aborted) throw new SyncCancelledError();

      // Git baseline commit for this snapshot.
      await this.git.init(paths.repo);
      const conflictPaths = records
        .filter((record) => record.syncStatus === 'CONFLICT')
        .map((record) => record.relativePath);
      const commit = await this.git.commitAll(
        paths.repo,
        `Sync snapshot ${snapshotId} (${manifest.length} remote files)`,
        { excludePaths: conflictPaths },
      );
      stats.commitHash = commit?.hash ?? null;

      const repository = await this.deps.prisma.gitRepository.upsert({
        where: { websiteId: run.websiteId },
        update: {
          ...(commit ? { lastCommitHash: commit.hash } : {}),
          remoteSnapshotId: snapshotId,
        },
        create: {
          websiteId: run.websiteId,
          repositoryPath: paths.repo,
          lastCommitHash: commit?.hash ?? null,
          remoteSnapshotId: snapshotId,
        },
      });

      const finalUsage = await this.workspace.usageBytes(run.websiteId);
      await this.deps.prisma.workspace.upsert({
        where: { websiteId: run.websiteId },
        update: {
          status: 'READY',
          repositoryId: repository.id,
          lastUsedAt: new Date(),
          diskUsageBytes: finalUsage,
        },
        create: {
          websiteId: run.websiteId,
          localPath: paths.root,
          repositoryId: repository.id,
          status: 'READY',
          lastUsedAt: new Date(),
          diskUsageBytes: finalUsage,
        },
      });
      await this.deps.prisma.website.update({
        where: { id: run.websiteId },
        data: { workspacePath: paths.root, status: 'ACTIVE' },
      });

      if (commit) {
        await this.deps.prisma.gitCommit.create({
          data: {
            repositoryId: repository.id,
            commitHash: commit.hash,
            branch: 'main',
            message: `Sync snapshot ${snapshotId}`,
            filesChanged: commit.filesChanged,
            insertions: commit.insertions,
            deletions: commit.deletions,
          },
        });
      }

      stats.durationMs = Date.now() - startedAt;
      // Guarded so a run cancelled out-of-band is never overwritten as COMPLETED.
      await this.deps.prisma.$transaction(async (tx) => {
        const runUpdate = await tx.syncRun.updateMany({
          where: { id: run.id, status: 'RUNNING' },
          data: {
            status: 'COMPLETED',
            finishedAt: new Date(),
            stats: stats as unknown as Prisma.InputJsonValue,
          },
        });
        if (runUpdate.count === 0) throw new SyncCancelledError();
        const snapshotUpdate = await tx.syncSnapshot.updateMany({
          where: { id: snapshot.id, syncStatus: 'RUNNING' },
          data: {
            syncStatus: 'COMPLETED',
            changedFiles: stats.downloaded + stats.deleted,
            deletedFiles: stats.deleted,
            completedAt: new Date(),
          },
        });
        if (snapshotUpdate.count === 0) throw new SyncCancelledError();
      });

      await this.pruneSnapshots(run.websiteId).catch(() => undefined);

      return stats;
    } catch (error) {
      const message = errorMessage(error);
      const code = (error as { code?: string }).code ?? 'SYNC_FAILED';
      const cancelled =
        error instanceof SyncCancelledError || code === 'SYNC_CANCELLED' || signal?.aborted === true;
      const status = cancelled ? 'CANCELLED' : 'FAILED';
      if (snapshotId) {
        await this.deps.prisma.syncSnapshot
          .updateMany({
            where: { id: snapshotId, syncStatus: 'RUNNING' },
            data: {
              syncStatus: status,
              error: { code, message },
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
      }
      await this.deps.prisma.syncRun
        .updateMany({
          where: { id: run.id, status: 'RUNNING' },
          data: {
            status,
            finishedAt: new Date(),
            error: { code, message },
            stats: { ...stats, durationMs: Date.now() - startedAt } as unknown as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
      const usageAfterFailure = await this.workspace.usageBytes(run.websiteId).catch(() => null);
      if (usageAfterFailure !== null) {
        await this.deps.prisma.workspace
          .updateMany({
            where: { websiteId: run.websiteId },
            data: { diskUsageBytes: usageAfterFailure },
          })
          .catch(() => undefined);
      }
      throw error;
    } finally {
      await connector.close().catch(() => undefined);
    }
  }

  /**
   * Retention helper: keeps the newest `keep` snapshots for a website and
   * deletes older ones (file records cascade).
   */
  async pruneSnapshots(websiteId: string, keep = 10): Promise<number> {
    const stale = await this.deps.prisma.syncSnapshot.findMany({
      where: { websiteId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
      skip: Math.max(0, keep),
    });
    if (stale.length === 0) return 0;
    const result = await this.deps.prisma.syncSnapshot.deleteMany({
      where: { id: { in: stale.map((snapshot) => snapshot.id) } },
    });
    return result.count;
  }
}

export type { RemoteConnector };
