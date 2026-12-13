import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Client, type AccessOptions, type FileInfo } from 'basic-ftp';
import { mapRemoteError } from './errors.js';
import type {
  PermissionReport,
  RemoteConnectionConfig,
  RemoteConnector,
  RemoteEntry,
  StorageInfo,
} from './types.js';

/**
 * The subset of basic-ftp used by this connector. Kept as an interface so the
 * serialization behaviour can be unit-tested with a fake client.
 */
export interface FtpsClientLike {
  access(options: AccessOptions): Promise<unknown>;
  list(remotePath?: string): Promise<FileInfo[]>;
  downloadTo(localPath: string, remotePath: string, startAt?: number): Promise<unknown>;
  uploadFrom(source: Readable | string, remotePath: string): Promise<unknown>;
  ensureDir(remotePath: string): Promise<unknown>;
  rename(from: string, to: string): Promise<unknown>;
  remove(remotePath: string, ignoreErrorCodes?: boolean): Promise<unknown>;
  pwd(): Promise<string>;
  close(): void;
}

/** Collapses duplicate separators and strips a trailing slash (except root). */
export function normalizeRemotePath(remotePath: string): string {
  const collapsed = remotePath.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (collapsed === '' || collapsed === '.') return '.';
  const trimmed = collapsed.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** Joins a root and a child path without ever duplicating the root. */
export function joinRemotePath(root: string, name: string): string {
  const base = normalizeRemotePath(root);
  const child = normalizeRemotePath(name)
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!child || child === '.') return base;
  if (base === '.') return child;
  if (base === '/') return `/${child}`;
  return `${base}/${child}`;
}

export class FtpsConnector implements RemoteConnector {
  /** basic-ftp allows exactly one task per client; every operation goes through here. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: RemoteConnectionConfig,
    private readonly client: FtpsClientLike = new Client(15_000),
  ) {}

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async connect(): Promise<void> {
    try {
      // No cd(): every path (list/download/...) is already rooted, so changing
      // directory here would apply the configured root twice.
      await this.serialize(() =>
        this.client.access({
          host: this.config.host,
          port: this.config.port,
          user: this.config.username,
          password: this.config.password,
          secure: true, // FTPS (explicit TLS); plain FTP is intentionally unsupported
          secureOptions: { rejectUnauthorized: true },
        }),
      );
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async testPermissions(options: { write?: boolean } = {}): Promise<PermissionReport> {
    const root = normalizeRemotePath(this.config.remoteRootPath);
    try {
      const entries = await this.serialize(() => this.client.list(root));
      let canWrite: boolean | null = null;
      if (options.write) {
        const probe = joinRemotePath(root, `.aiwm-write-test-${process.pid}-${Date.now()}`);
        try {
          await this.serialize(() => this.client.uploadFrom(Readable.from(['']), probe));
          await this.serialize(() => this.client.remove(probe));
          canWrite = true;
        } catch {
          canWrite = false;
        }
      }
      return { rootExists: true, canRead: true, canWrite, listingSample: entries.length };
    } catch (error) {
      throw mapRemoteError(error, 'READ_DENIED');
    }
  }

  async storageInfo(): Promise<StorageInfo | null> {
    try {
      await this.serialize(() => this.client.pwd());
    } catch {
      return null;
    }
    return null;
  }

  async *list(root: string): AsyncIterable<RemoteEntry> {
    const stack: string[] = [normalizeRemotePath(root)];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      let entries: FileInfo[];
      try {
        entries = await this.serialize(() => this.client.list(dir));
      } catch (error) {
        throw mapRemoteError(error, 'READ_DENIED');
      }
      for (const entry of entries) {
        const remotePath = joinRemotePath(dir, entry.name);
        if (entry.isDirectory) {
          stack.push(remotePath);
          yield {
            path: remotePath,
            type: 'dir',
            size: 0,
            mtime: entry.modifiedAt ?? new Date(0),
            mode: 0,
          };
        } else if (entry.isSymbolicLink) {
          yield {
            path: remotePath,
            type: 'symlink',
            size: 0,
            mtime: entry.modifiedAt ?? new Date(0),
            mode: 0,
          };
        } else {
          yield {
            path: remotePath,
            type: 'file',
            size: entry.size,
            mtime: entry.modifiedAt ?? new Date(0),
            mode: 0,
          };
        }
      }
    }
  }

  async download(remotePath: string, localPath: string): Promise<void> {
    try {
      await mkdir(path.dirname(localPath), { recursive: true });
      await this.serialize(() =>
        this.client.downloadTo(localPath, normalizeRemotePath(remotePath)),
      );
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    try {
      await this.serialize(() =>
        this.client.uploadFrom(localPath, normalizeRemotePath(remotePath)),
      );
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    try {
      await this.serialize(() => this.client.ensureDir(normalizeRemotePath(remotePath)));
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async rename(from: string, to: string): Promise<void> {
    try {
      await this.serialize(() =>
        this.client.rename(normalizeRemotePath(from), normalizeRemotePath(to)),
      );
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async close(): Promise<void> {
    await this.serialize(async () => {
      this.client.close();
    });
  }
}
