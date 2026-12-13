import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  PermissionReport,
  RemoteConnector,
  RemoteEntry,
  StorageInfo,
} from './types.js';

/**
 * Filesystem-backed connector used for development and for sync-engine tests.
 * It implements the same contract as the SFTP/FTPS connectors, rooted at `rootDir`.
 */
export class LocalConnector implements RemoteConnector {
  constructor(private readonly rootDir: string) {}

  async connect(): Promise<void> {
    const info = await stat(this.rootDir).catch(() => null);
    if (!info?.isDirectory()) {
      throw new Error(`Local remote root does not exist: ${this.rootDir}`);
    }
  }

  async testPermissions(options: { write?: boolean } = {}): Promise<PermissionReport> {
    const entries = await readdir(this.rootDir);
    let canWrite: boolean | null = null;
    if (options.write) {
      const probe = path.join(this.rootDir, `.aiwm-write-test-${process.pid}-${Date.now()}`);
      try {
        await writeFile(probe, '');
        await rm(probe);
        canWrite = true;
      } catch {
        canWrite = false;
      }
    }
    return { rootExists: true, canRead: true, canWrite, listingSample: entries.length };
  }

  async storageInfo(): Promise<StorageInfo | null> {
    return null;
  }

  async *list(root: string): AsyncIterable<RemoteEntry> {
    const base = path.join(this.rootDir, root);
    yield* this.walk(base, '');
  }

  private async *walk(absDir: string, relDir: string): AsyncGenerator<RemoteEntry> {
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = path.join(absDir, entry.name);
      const info = await stat(abs);
      if (entry.isDirectory()) {
        yield { path: rel, type: 'dir', size: 0, mtime: info.mtime, mode: info.mode };
        yield* this.walk(abs, rel);
      } else if (entry.isSymbolicLink()) {
        yield { path: rel, type: 'symlink', size: 0, mtime: info.mtime, mode: info.mode };
      } else {
        yield {
          path: rel,
          type: 'file',
          size: info.size,
          mtime: info.mtime,
          mode: info.mode,
        };
      }
    }
  }

  async download(remotePath: string, localPath: string): Promise<void> {
    const source = path.join(this.rootDir, remotePath);
    await mkdir(path.dirname(localPath), { recursive: true });
    await copyFile(source, `${localPath}.part`);
    await rename(`${localPath}.part`, localPath);
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    const target = path.join(this.rootDir, remotePath);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(localPath, target);
  }

  async mkdir(remotePath: string): Promise<void> {
    await mkdir(path.join(this.rootDir, remotePath), { recursive: true });
  }

  async rename(from: string, to: string): Promise<void> {
    await rename(path.join(this.rootDir, from), path.join(this.rootDir, to));
  }

  async close(): Promise<void> {
    // nothing to close
  }

  /** Test helper: reads a remote file as text. */
  async readText(remotePath: string): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(path.join(this.rootDir, remotePath))) {
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}
