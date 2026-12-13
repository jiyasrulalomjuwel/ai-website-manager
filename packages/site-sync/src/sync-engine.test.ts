import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@aiwm/database';
import { LocalConnector, type RemoteConnector, type RemoteEntry } from '@aiwm/remote-connectors';
import { SyncEngine } from './sync-engine';
import type { SyncEngineDeps, SyncRunStats } from './types';
import { WorkspaceManager } from './workspace';

try {
  process.loadEnvFile('../../.env');
} catch {
  // CI provides DATABASE_URL directly.
}

const prisma = getPrismaClient();
const suffix = Date.now().toString(36);
const remoteRoot = mkdtempSync(path.join(tmpdir(), 'aiwm-remote-'));
const workspaceRoot = mkdtempSync(path.join(tmpdir(), 'aiwm-workspaces-'));

let tenantId = '';
let userId = '';
let websiteId = '';

const connectorConfig = {
  protocol: 'SFTP' as const,
  host: 'local',
  port: 0,
  username: 'test',
  remoteRootPath: '.',
};

function engine(connector = new LocalConnector(remoteRoot)): SyncEngine {
  return new SyncEngine({
    prisma,
    workspaceRoot,
    connectorFactory: () => connector,
    connectorConfig,
    limits: { maxFileBytes: 1024 },
  });
}

async function createRun(mode: 'INITIAL' | 'INCREMENTAL') {
  return prisma.syncRun.create({
    data: { websiteId, direction: 'REMOTE_TO_LOCAL', mode, status: 'PENDING' },
  });
}

interface IsolatedSite {
  websiteId: string;
  remote: string;
  workspaceRoot: string;
  repo: string;
  engine(connector?: RemoteConnector, overrides?: Partial<SyncEngineDeps>): SyncEngine;
  run(connector?: RemoteConnector, overrides?: Partial<SyncEngineDeps>): Promise<SyncRunStats>;
  createRun(): Promise<{ id: string }>;
  cleanup(): Promise<void>;
}

let isolatedCounter = 0;

/** Fresh website/remote/workspace so each test starts from a clean baseline. */
async function isolatedSite(): Promise<IsolatedSite> {
  const website = await prisma.website.create({
    data: {
      tenantId,
      name: `Isolated ${suffix}-${isolatedCounter}`,
      domain: `iso-${suffix}-${isolatedCounter++}.test`,
    },
  });
  const remote = mkdtempSync(path.join(tmpdir(), 'aiwm-remote-iso-'));
  const workspaceRootDir = mkdtempSync(path.join(tmpdir(), 'aiwm-ws-iso-'));
  const repo = path.join(workspaceRootDir, website.id, 'repo');

  const engine = (
    connector: RemoteConnector = new LocalConnector(remote),
    overrides: Partial<SyncEngineDeps> = {},
  ): SyncEngine =>
    new SyncEngine({
      prisma,
      workspaceRoot: workspaceRootDir,
      connectorFactory: () => connector,
      connectorConfig,
      limits: { maxFileBytes: 1024 },
      ...overrides,
    });

  const createRunForSite = () =>
    prisma.syncRun.create({
      data: { websiteId: website.id, direction: 'REMOTE_TO_LOCAL', mode: 'INCREMENTAL', status: 'PENDING' },
    });

  const run = async (
    connector?: RemoteConnector,
    overrides?: Partial<SyncEngineDeps>,
  ): Promise<SyncRunStats> => {
    const runRow = await createRunForSite();
    return engine(connector, overrides).run(runRow.id);
  };

  return {
    websiteId: website.id,
    remote,
    workspaceRoot: workspaceRootDir,
    repo,
    engine,
    run,
    createRun: createRunForSite,
    async cleanup() {
      await prisma.website.delete({ where: { id: website.id } }).catch(() => undefined);
      rmSync(remote, { recursive: true, force: true });
      rmSync(workspaceRootDir, { recursive: true, force: true });
    },
  };
}

/** Reports a bogus (small) size in listings so the engine must verify downloads. */
class LyingSizeConnector extends LocalConnector {
  constructor(
    root: string,
    private readonly listedSize: number,
  ) {
    super(root);
  }

  override async *list(root: string): AsyncIterable<RemoteEntry> {
    for await (const entry of super.list(root)) {
      yield entry.type === 'file' ? { ...entry, size: this.listedSize } : entry;
    }
  }
}

beforeAll(async () => {
  const tenant = await prisma.tenant.create({ data: { name: `sync-test-${suffix}` } });
  tenantId = tenant.id;
  const user = await prisma.user.create({
    data: { name: 'Sync Test', email: `sync-${suffix}@test.local`, passwordHash: 'x' },
  });
  userId = user.id;
  const website = await prisma.website.create({
    data: { tenantId, name: 'Sync Site', domain: `sync-${suffix}.test` },
  });
  websiteId = website.id;

  mkdirSync(path.join(remoteRoot, 'assets'), { recursive: true });
  mkdirSync(path.join(remoteRoot, 'nested'), { recursive: true });
  mkdirSync(path.join(remoteRoot, 'node_modules'), { recursive: true });
  writeFileSync(path.join(remoteRoot, 'index.html'), '<h1>home</h1>');
  writeFileSync(path.join(remoteRoot, 'assets', 'app.js'), 'console.log(1);');
  writeFileSync(path.join(remoteRoot, 'nested', 'page.html'), '<p>nested</p>');
  writeFileSync(path.join(remoteRoot, '.env'), 'SECRET=should-not-sync');
  writeFileSync(path.join(remoteRoot, 'node_modules', 'dep.js'), 'module.exports = 1;');
  writeFileSync(path.join(remoteRoot, 'big.bin'), Buffer.alloc(2000, 1));
  symlinkSync(path.join(remoteRoot, 'index.html'), path.join(remoteRoot, 'link.html'));
});

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { websiteId } });
  await prisma.gitRepository.deleteMany({ where: { websiteId } });
  await prisma.syncRun.deleteMany({ where: { websiteId } });
  await prisma.syncSnapshot.deleteMany({ where: { websiteId } });
  await prisma.website.deleteMany({ where: { id: websiteId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
  await prisma.$disconnect();
  rmSync(remoteRoot, { recursive: true, force: true });
  rmSync(workspaceRoot, { recursive: true, force: true });
});

describe('SyncEngine (integration, local connector)', () => {
  it('performs the initial import with exclusions and a git commit', async () => {
    const run = await createRun('INITIAL');
    const stats = await engine().run(run.id);

    expect(stats.downloaded).toBe(3);
    expect(stats.skipped).toBe(2); // big.bin + symlink
    expect(stats.errors).toBe(0);
    expect(stats.commitHash).toBeTruthy();

    const repo = path.join(workspaceRoot, websiteId, 'repo');
    expect(readFileSync(path.join(repo, 'index.html'), 'utf8')).toBe('<h1>home</h1>');
    expect(readFileSync(path.join(repo, 'assets', 'app.js'), 'utf8')).toBe('console.log(1);');
    expect(() => readFileSync(path.join(repo, '.env'))).toThrow();
    expect(() => readFileSync(path.join(repo, 'node_modules', 'dep.js'))).toThrow();

    const snapshot = await prisma.syncSnapshot.findFirstOrThrow({
      where: { websiteId },
      orderBy: { createdAt: 'desc' },
    });
    expect(snapshot.syncStatus).toBe('COMPLETED');
    expect(snapshot.totalFiles).toBe(3);

    const repository = await prisma.gitRepository.findUniqueOrThrow({ where: { websiteId } });
    expect(repository.lastCommitHash).toBe(stats.commitHash);
    const commits = await prisma.gitCommit.count({ where: { repositoryId: repository.id } });
    expect(commits).toBe(1);
  });

  it('does not download or commit anything when nothing changed', async () => {
    const repositoryBefore = await prisma.gitRepository.findUniqueOrThrow({ where: { websiteId } });
    const run = await createRun('INCREMENTAL');
    const stats = await engine().run(run.id);

    expect(stats.downloaded).toBe(0);
    expect(stats.unchanged).toBe(3);
    expect(stats.commitHash).toBeNull();
    const repositoryAfter = await prisma.gitRepository.findUniqueOrThrow({ where: { websiteId } });
    expect(repositoryAfter.lastCommitHash).toBe(repositoryBefore.lastCommitHash);
  });

  it('downloads only changed and new files incrementally', async () => {
    writeFileSync(path.join(remoteRoot, 'assets', 'app.js'), 'console.log(2);');
    writeFileSync(path.join(remoteRoot, 'new.css'), 'body { color: red; }');

    const run = await createRun('INCREMENTAL');
    const stats = await engine().run(run.id);

    expect(stats.downloaded).toBe(2);
    expect(stats.unchanged).toBe(2);
    const repo = path.join(workspaceRoot, websiteId, 'repo');
    expect(readFileSync(path.join(repo, 'assets', 'app.js'), 'utf8')).toBe('console.log(2);');
    expect(readFileSync(path.join(repo, 'new.css'), 'utf8')).toBe('body { color: red; }');
  });

  it('marks a conflict when remote and local both changed, preserving both', async () => {
    const repo = path.join(workspaceRoot, websiteId, 'repo');
    writeFileSync(path.join(repo, 'index.html'), '<h1>local edit</h1>');
    writeFileSync(path.join(remoteRoot, 'index.html'), '<h1>remote edit</h1>');

    const run = await createRun('INCREMENTAL');
    const stats = await engine().run(run.id);

    expect(stats.conflicts).toBe(1);
    expect(readFileSync(path.join(repo, 'index.html'), 'utf8')).toBe('<h1>local edit</h1>');
    const conflictCopy = readdirSync(repo).find((name) => name.startsWith('index.html.remote-conflict-'));
    expect(conflictCopy).toBeTruthy();
    expect(readFileSync(path.join(repo, conflictCopy!), 'utf8')).toBe('<h1>remote edit</h1>');

    const conflictRecord = await prisma.syncFileRecord.findFirst({
      where: {
        snapshot: { websiteId },
        relativePath: 'index.html',
        syncStatus: 'CONFLICT',
      },
    });
    expect(conflictRecord).toBeTruthy();
  });

  it('deletes locally when the remote file is removed and the local copy is untouched', async () => {
    rmSync(path.join(remoteRoot, 'nested', 'page.html'));

    const run = await createRun('INCREMENTAL');
    const stats = await engine().run(run.id);

    expect(stats.deleted).toBe(1);
    const repo = path.join(workspaceRoot, websiteId, 'repo');
    expect(() => readFileSync(path.join(repo, 'nested', 'page.html'))).toThrow();
  });

  it('never performs write operations on the remote server', async () => {
    class NoWriteConnector extends LocalConnector {
      override async upload(): Promise<void> {
        throw new Error('REMOTE_WRITE_ATTEMPTED');
      }
      override async mkdir(): Promise<void> {
        throw new Error('REMOTE_WRITE_ATTEMPTED');
      }
      override async rename(): Promise<void> {
        throw new Error('REMOTE_WRITE_ATTEMPTED');
      }
    }
    writeFileSync(path.join(remoteRoot, 'another.html'), '<p>new</p>');
    const run = await createRun('INCREMENTAL');
    const stats = await engine(new NoWriteConnector(remoteRoot)).run(run.id);
    expect(stats.downloaded).toBe(1);
  });

  it('carries an unresolved conflict forward until the user resolves it', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'doc.html'), 'v1');
      await site.run();

      writeFileSync(path.join(site.repo, 'doc.html'), 'local-edit');
      writeFileSync(path.join(site.remote, 'doc.html'), 'remote-edit-1');
      let stats = await site.run();
      expect(stats.conflicts).toBe(1);

      // Remote unchanged: conflict is still carried, local file untouched.
      stats = await site.run();
      expect(stats.conflicts).toBe(1);
      expect(stats.downloaded).toBe(0);
      expect(readFileSync(path.join(site.repo, 'doc.html'), 'utf8')).toBe('local-edit');

      // Remote changed again while unresolved: never overwrite local.
      writeFileSync(path.join(site.remote, 'doc.html'), 'remote-edit-2');
      stats = await site.run();
      expect(stats.conflicts).toBe(1);
      expect(readFileSync(path.join(site.repo, 'doc.html'), 'utf8')).toBe('local-edit');
      const copies = readdirSync(site.repo).filter((name) =>
        name.startsWith('doc.html.remote-conflict-'),
      );
      expect(copies.map((name) => readFileSync(path.join(site.repo, name), 'utf8'))).toContain(
        'remote-edit-2',
      );

      // Remote deleted while unresolved: local file is kept, still a conflict.
      rmSync(path.join(site.remote, 'doc.html'));
      stats = await site.run();
      expect(stats.conflicts).toBe(1);
      expect(stats.deleted).toBe(0);
      expect(readFileSync(path.join(site.repo, 'doc.html'), 'utf8')).toBe('local-edit');

      const snapshot = await prisma.syncSnapshot.findFirstOrThrow({
        where: { websiteId: site.websiteId },
        orderBy: { createdAt: 'desc' },
      });
      const record = await prisma.syncFileRecord.findFirstOrThrow({
        where: { snapshotId: snapshot.id, relativePath: 'doc.html' },
      });
      expect(record.syncStatus).toBe('CONFLICT');
    } finally {
      await site.cleanup();
    }
  });

  it('cannot negate mandatory exclusions with user patterns', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, '.env'), 'SECRET=1');
      writeFileSync(path.join(site.remote, '.env.local'), 'SECRET=2');
      writeFileSync(path.join(site.remote, '.ENV'), 'SECRET=3');
      writeFileSync(path.join(site.remote, 'key.pem'), 'pem');
      writeFileSync(path.join(site.remote, 'keep.map'), 'map');
      writeFileSync(path.join(site.remote, 'index.html'), 'ok');

      const stats = await site.run(undefined, {
        userExcludes: ['!.env', '!*.pem', '!keep.map'],
      });

      expect(stats.downloaded).toBe(2); // index.html + keep.map
      expect(() => readFileSync(path.join(site.repo, '.env'))).toThrow();
      expect(() => readFileSync(path.join(site.repo, '.env.local'))).toThrow();
      expect(() => readFileSync(path.join(site.repo, '.ENV'))).toThrow();
      expect(() => readFileSync(path.join(site.repo, 'key.pem'))).toThrow();
      expect(readFileSync(path.join(site.repo, 'keep.map'), 'utf8')).toBe('map');
    } finally {
      await site.cleanup();
    }
  });

  it('enforces the per-file limit on the actual downloaded size', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'big.txt'), Buffer.alloc(2000, 1));
      const stats = await site.run(new LyingSizeConnector(site.remote, 10));

      expect(stats.skipped).toBe(1);
      expect(stats.downloaded).toBe(0);
      expect(() => readFileSync(path.join(site.repo, 'big.txt'))).toThrow();

      const record = await prisma.syncFileRecord.findFirst({
        where: { snapshot: { websiteId: site.websiteId }, relativePath: 'big.txt' },
      });
      expect(record?.syncStatus).toBe('SKIPPED');
      expect(record?.error).toContain('FILE_TOO_LARGE');
    } finally {
      await site.cleanup();
    }
  });

  it('refuses when cumulative downloaded bytes exceed maxTotalBytes', async () => {
    const site = await isolatedSite();
    try {
      for (const name of ['a.txt', 'b.txt', 'c.txt']) {
        writeFileSync(path.join(site.remote, name), 'x'.repeat(8));
      }
      await expect(
        site.run(new LyingSizeConnector(site.remote, 1), {
          limits: { maxFileBytes: 1024, maxTotalBytes: 10, downloadConcurrency: 1 },
        }),
      ).rejects.toMatchObject({ code: 'SYNC_LIMIT_EXCEEDED' });
    } finally {
      await site.cleanup();
    }
  });

  it('refuses when the workspace exceeds maxWorkspaceBytes and records disk usage', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'index.html'), '<h1>home</h1>');
      await site.run();

      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { websiteId: site.websiteId },
      });
      expect(workspace.diskUsageBytes).toBeGreaterThan(0n);

      await expect(
        site.run(undefined, { maxWorkspaceBytes: 10 }),
      ).rejects.toMatchObject({ code: 'SYNC_LIMIT_EXCEEDED' });
    } finally {
      await site.cleanup();
    }
  });

  it('cancels cleanly via an AbortSignal without marking the run completed', async () => {
    class AbortOnDownload extends LocalConnector {
      constructor(
        root: string,
        private readonly controller: AbortController,
      ) {
        super(root);
      }
      override async download(remotePath: string, localPath: string): Promise<void> {
        await super.download(remotePath, localPath);
        this.controller.abort();
      }
    }
    const site = await isolatedSite();
    try {
      for (const name of ['a.txt', 'b.txt', 'c.txt']) {
        writeFileSync(path.join(site.remote, name), name);
      }
      const controller = new AbortController();
      const runRow = await site.createRun();
      await expect(
        site
          .engine(new AbortOnDownload(site.remote, controller), {
            limits: { downloadConcurrency: 1, maxFileBytes: 1024 },
          })
          .run(runRow.id, { signal: controller.signal }),
      ).rejects.toMatchObject({ code: 'SYNC_CANCELLED' });

      const storedRun = await prisma.syncRun.findUniqueOrThrow({ where: { id: runRow.id } });
      expect(storedRun.status).toBe('CANCELLED');
      const snapshot = await prisma.syncSnapshot.findFirstOrThrow({
        where: { websiteId: site.websiteId },
        orderBy: { createdAt: 'desc' },
      });
      expect(snapshot.syncStatus).toBe('CANCELLED');
    } finally {
      await site.cleanup();
    }
  });

  it('treats an already-applied remote change as unchanged after a crash', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'crash.txt'), 'v1');
      await site.run();

      // Simulate a crash after the download landed but before the snapshot was recorded.
      writeFileSync(path.join(site.repo, 'crash.txt'), 'v2');
      writeFileSync(path.join(site.remote, 'crash.txt'), 'v2');

      const stats = await site.run();
      expect(stats.conflicts).toBe(0);
      expect(stats.unchanged).toBe(1);

      const snapshot = await prisma.syncSnapshot.findFirstOrThrow({
        where: { websiteId: site.websiteId },
        orderBy: { createdAt: 'desc' },
      });
      const record = await prisma.syncFileRecord.findFirstOrThrow({
        where: { snapshotId: snapshot.id, relativePath: 'crash.txt' },
      });
      expect(record.syncStatus).toBe('UNCHANGED');
    } finally {
      await site.cleanup();
    }
  });

  it('reconciles local divergence when the remote file is unchanged', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'diverged.txt'), 'v1');
      writeFileSync(path.join(site.remote, 'missing.txt'), 'v1');
      await site.run();

      writeFileSync(path.join(site.repo, 'diverged.txt'), 'local-only');
      rmSync(path.join(site.repo, 'missing.txt'));

      const stats = await site.run();
      expect(stats.conflicts).toBe(1);
      expect(stats.downloaded).toBe(1);
      expect(readFileSync(path.join(site.repo, 'diverged.txt'), 'utf8')).toBe('local-only');
      expect(readFileSync(path.join(site.repo, 'missing.txt'), 'utf8')).toBe('v1');
    } finally {
      await site.cleanup();
    }
  });

  it('continues after a per-file error and records an ERROR row', async () => {
    class FailOneConnector extends LocalConnector {
      override async download(remotePath: string, localPath: string): Promise<void> {
        if (remotePath.endsWith('bad.txt')) throw new Error('simulated read failure');
        return super.download(remotePath, localPath);
      }
    }
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'bad.txt'), 'bad');
      writeFileSync(path.join(site.remote, 'good.txt'), 'good');

      const stats = await site.run(new FailOneConnector(site.remote), {
        limits: { downloadConcurrency: 1, maxFileBytes: 1024 },
      });
      expect(stats.errors).toBe(1);
      expect(stats.downloaded).toBe(1);
      expect(readFileSync(path.join(site.repo, 'good.txt'), 'utf8')).toBe('good');

      const record = await prisma.syncFileRecord.findFirst({
        where: { snapshot: { websiteId: site.websiteId }, relativePath: 'bad.txt' },
      });
      expect(record?.syncStatus).toBe('ERROR');
      expect(record?.error).toContain('simulated read failure');

      const runRow = await prisma.syncRun.findFirstOrThrow({
        where: { websiteId: site.websiteId },
        orderBy: { startedAt: 'desc' },
      });
      expect(runRow.status).toBe('COMPLETED');
    } finally {
      await site.cleanup();
    }
  });

  it('aborts the run on a connection-level failure', async () => {
    class AuthFailConnector extends LocalConnector {
      override async download(): Promise<void> {
        throw Object.assign(new Error('authentication failed'), { code: 'AUTH_FAILED' });
      }
    }
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'a.txt'), 'a');
      const runRow = await site.createRun();
      await expect(site.engine(new AuthFailConnector(site.remote)).run(runRow.id)).rejects.toThrow(
        'authentication failed',
      );
      const storedRun = await prisma.syncRun.findUniqueOrThrow({ where: { id: runRow.id } });
      expect(storedRun.status).toBe('FAILED');
    } finally {
      await site.cleanup();
    }
  });

  it('never collides temp files with real .part/.incoming names', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'a.txt'), 'A');
      writeFileSync(path.join(site.remote, 'a.txt.part'), 'PART');
      writeFileSync(path.join(site.remote, 'a.txt.incoming'), 'INCOMING');

      const stats = await site.run();
      expect(stats.downloaded).toBe(3);
      expect(readFileSync(path.join(site.repo, 'a.txt'), 'utf8')).toBe('A');
      expect(readFileSync(path.join(site.repo, 'a.txt.part'), 'utf8')).toBe('PART');
      expect(readFileSync(path.join(site.repo, 'a.txt.incoming'), 'utf8')).toBe('INCOMING');
      expect(readdirSync(path.join(site.workspaceRoot, site.websiteId, 'tmp'))).toEqual([]);
    } finally {
      await site.cleanup();
    }
  });

  it('prunes snapshots beyond the retention window', async () => {
    const site = await isolatedSite();
    try {
      for (let index = 0; index < 3; index += 1) await site.run();
      const deleted = await site.engine().pruneSnapshots(site.websiteId, 2);
      expect(deleted).toBe(1);
      expect(await prisma.syncSnapshot.count({ where: { websiteId: site.websiteId } })).toBe(2);
    } finally {
      await site.cleanup();
    }
  });

  it('retries once when the downloaded size does not match the listing', async () => {
    class FlakyDownloadConnector extends LocalConnector {
      downloads = 0;
      override async download(remotePath: string, localPath: string): Promise<void> {
        this.downloads += 1;
        if (this.downloads === 1) {
          writeFileSync(localPath, 'short');
          return;
        }
        return super.download(remotePath, localPath);
      }
    }
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'file.txt'), 'complete');
      const connector = new FlakyDownloadConnector(site.remote);
      const stats = await site.run(connector);
      expect(stats.downloaded).toBe(1);
      expect(connector.downloads).toBe(2);
      expect(readFileSync(path.join(site.repo, 'file.txt'), 'utf8')).toBe('complete');
    } finally {
      await site.cleanup();
    }
  });

  it('re-imports when the git baseline is gone even though the repo directory exists', async () => {
    const site = await isolatedSite();
    try {
      writeFileSync(path.join(site.remote, 'file.txt'), 'v1');
      await site.run();
      rmSync(path.join(site.repo, '.git'), { recursive: true, force: true });
      writeFileSync(path.join(site.remote, 'file.txt'), 'v2');

      const stats = await site.run();
      // With the stale baseline trusted, the untouched local file would have
      // been overwritten. Detecting the missing .git makes it an untracked
      // local file instead, which is never overwritten.
      expect(stats.conflicts).toBe(1);
      expect(stats.downloaded).toBe(0);
      expect(readFileSync(path.join(site.repo, 'file.txt'), 'utf8')).toBe('v1');
    } finally {
      await site.cleanup();
    }
  });

  it('rejects symlink escapes when resolving workspace paths', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aiwm-jail-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'aiwm-outside-'));
    try {
      mkdirSync(path.join(root, 'site', 'repo'), { recursive: true });
      symlinkSync(outside, path.join(root, 'site', 'repo', 'escape'));
      const workspace = new WorkspaceManager(root);
      expect(() => workspace.resolve('site', 'escape/secret.txt')).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
