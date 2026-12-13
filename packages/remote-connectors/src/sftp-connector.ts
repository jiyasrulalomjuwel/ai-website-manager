import { createHash } from 'node:crypto';
import path from 'node:path';
import SftpClient from 'ssh2-sftp-client';
import { mapRemoteError } from './errors.js';
import type {
  PermissionReport,
  RemoteConnectionConfig,
  RemoteConnector,
  RemoteEntry,
  StorageInfo,
} from './types.js';

interface SftpFileInfo {
  type: string;
  name: string;
  size: number;
  modifyTime: number;
  accessTime: number;
  rights?: { user: string; group: string; other: string };
  attrs?: { mode?: number };
}

function posixJoin(base: string, name: string): string {
  return base.endsWith('/') ? `${base}${name}` : `${base}/${name}`;
}

/** Converts ssh2-style rights ("rwxr-x---") to a numeric POSIX mode. */
function rightsToMode(rights?: { user: string; group: string; other: string }): number {
  if (!rights) return 0;
  const bits = (right: string): number =>
    (right.includes('r') ? 4 : 0) | (right.includes('w') ? 2 : 0) | (right.includes('x') ? 1 : 0);
  return (bits(rights.user) << 6) | (bits(rights.group) << 3) | bits(rights.other);
}

function entryMode(entry: SftpFileInfo): number {
  // ssh2 exposes the full mode in attrs; the wrapper typing only exposes rights.
  return entry.attrs?.mode ?? rightsToMode(entry.rights);
}

export class SftpConnector implements RemoteConnector {
  private readonly client = new SftpClient();
  private hostKeyFingerprint?: string;

  constructor(private readonly config: RemoteConnectionConfig) {}

  async connect(): Promise<void> {
    try {
      await this.client.connect({
        host: this.config.host,
        port: this.config.port,
        username: this.config.username,
        password: this.config.password,
        privateKey: this.config.privateKey,
        passphrase: this.config.passphrase,
        readyTimeout: 15_000,
        hostVerifier: (key: Buffer): boolean => {
          const fingerprint = `SHA256:${createHash('sha256')
            .update(key)
            .digest('base64')
            .replace(/=+$/, '')}`;
          if (this.config.expectedHostKeyFingerprint) {
            return fingerprint === this.config.expectedHostKeyFingerprint;
          }
          this.hostKeyFingerprint ??= fingerprint;
          return true;
        },
      } as Parameters<typeof this.client.connect>[0]);
      await this.client.stat(this.config.remoteRootPath);
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  getHostKeyFingerprint(): string | undefined {
    return this.hostKeyFingerprint;
  }

  async testPermissions(options: { write?: boolean } = {}): Promise<PermissionReport> {
    const root = this.config.remoteRootPath;
    try {
      const info = await this.client.stat(root);
      const entries = await this.client.list(root);
      let canWrite: boolean | null = null;
      if (options.write) {
        const probe = posixJoin(root, `.aiwm-write-test-${process.pid}-${Date.now()}`);
        try {
          await this.client.put(Buffer.from(''), probe);
          await this.client.delete(probe, false);
          canWrite = true;
        } catch {
          canWrite = false;
        }
      }
      return {
        rootExists: Boolean(info),
        canRead: true,
        canWrite,
        listingSample: entries.length,
      };
    } catch (error) {
      throw mapRemoteError(error, 'READ_DENIED');
    }
  }

  async storageInfo(): Promise<StorageInfo | null> {
    return null; // SFTP has no portable storage-info request
  }

  async *list(root: string): AsyncIterable<RemoteEntry> {
    const stack: string[] = [root];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      let entries: SftpFileInfo[];
      try {
        entries = (await this.client.list(dir)) as unknown as SftpFileInfo[];
      } catch (error) {
        throw mapRemoteError(error, 'READ_DENIED');
      }
      for (const entry of entries) {
        const remotePath = posixJoin(dir, entry.name);
        if (entry.type === 'd') {
          stack.push(remotePath);
          yield {
            path: remotePath,
            type: 'dir',
            size: 0,
            mtime: new Date((entry.modifyTime ?? 0) * 1000),
            mode: entryMode(entry),
          };
        } else if (entry.type === 'l') {
          yield {
            path: remotePath,
            type: 'symlink',
            size: 0,
            mtime: new Date((entry.modifyTime ?? 0) * 1000),
            mode: entryMode(entry),
          };
        } else {
          yield {
            path: remotePath,
            type: 'file',
            size: entry.size ?? 0,
            mtime: new Date((entry.modifyTime ?? 0) * 1000),
            mode: entryMode(entry),
          };
        }
      }
    }
  }

  /**
   * Downloads a file. ssh2-sftp-client writes it with the process umask, so the
   * remote mode/executable bits are NOT preserved here; `list()` exposes the
   * mode for callers that need to restore permissions afterwards.
   */
  async download(remotePath: string, localPath: string): Promise<void> {
    try {
      await this.client.get(remotePath, localPath);
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    try {
      await this.client.put(localPath, remotePath);
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    try {
      await this.client.mkdir(remotePath, true);
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async rename(from: string, to: string): Promise<void> {
    try {
      await this.client.rename(from, to);
    } catch (error) {
      throw mapRemoteError(error);
    }
  }

  async close(): Promise<void> {
    await this.client.end();
  }
}

/** Remote paths are always POSIX; this is exported for the sync engine. */
export function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}
