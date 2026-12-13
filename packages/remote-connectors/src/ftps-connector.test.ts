import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { FileInfo, FileType, type AccessOptions } from 'basic-ftp';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FtpsConnector,
  joinRemotePath,
  normalizeRemotePath,
  type FtpsClientLike,
} from './ftps-connector';
import type { RemoteConnectionConfig } from './types';

const localRoot = mkdtempSync(path.join(tmpdir(), 'aiwm-ftps-local-'));
afterAll(() => rmSync(localRoot, { recursive: true, force: true }));

const config: RemoteConnectionConfig = {
  protocol: 'FTPS',
  host: 'ftp.test',
  port: 21,
  username: 'user',
  password: 'pass',
  remoteRootPath: '/var/www',
};

function fileInfo(name: string, size: number): FileInfo {
  const info = new FileInfo(name);
  info.type = FileType.File;
  info.size = size;
  return info;
}

/**
 * Fake basic-ftp client: any overlapping task is rejected exactly like the real
 * client ("task while another is running").
 */
class SerialFakeClient implements FtpsClientLike {
  active = 0;
  maxActive = 0;
  calls: string[] = [];
  entries: FileInfo[] = [fileInfo('a.txt', 3), fileInfo('b.txt', 4)];
  failOn?: string;

  private async task<T>(label: string, value: T, ms = 5): Promise<T> {
    this.calls.push(label);
    if (this.active > 0) throw new Error('task while another is running');
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (this.failOn && label.includes(this.failOn)) throw new Error(`failed: ${label}`);
      return value;
    } finally {
      this.active -= 1;
    }
  }

  access(_options: AccessOptions): Promise<unknown> {
    return this.task('access', {});
  }
  list(remotePath = '/'): Promise<FileInfo[]> {
    return this.task(`list:${remotePath}`, this.entries);
  }
  downloadTo(_localPath: string, remotePath: string): Promise<unknown> {
    return this.task(`download:${remotePath}`, {});
  }
  uploadFrom(_source: Readable | string, remotePath: string): Promise<unknown> {
    return this.task(`upload:${remotePath}`, {});
  }
  ensureDir(remotePath: string): Promise<unknown> {
    return this.task(`mkdir:${remotePath}`, {});
  }
  rename(from: string, to: string): Promise<unknown> {
    return this.task(`rename:${from}->${to}`, {});
  }
  remove(remotePath: string): Promise<unknown> {
    return this.task(`remove:${remotePath}`, {});
  }
  pwd(): Promise<string> {
    return this.task('pwd', '/');
  }
  close(): void {
    this.calls.push('close');
  }
}

describe('FTPS path building', () => {
  it('normalizes roots and never duplicates separators', () => {
    expect(normalizeRemotePath('')).toBe('.');
    expect(normalizeRemotePath('.')).toBe('.');
    expect(normalizeRemotePath('/')).toBe('/');
    expect(normalizeRemotePath('/var/www//')).toBe('/var/www');
    expect(normalizeRemotePath('public_html/')).toBe('public_html');
    expect(normalizeRemotePath('a\\b\\c')).toBe('a/b/c');
  });

  it('joins a child exactly once under the root', () => {
    expect(joinRemotePath('/var/www/', '/assets/app.js')).toBe('/var/www/assets/app.js');
    expect(joinRemotePath('/var/www', 'assets/app.js')).toBe('/var/www/assets/app.js');
    expect(joinRemotePath('/', 'index.html')).toBe('/index.html');
    expect(joinRemotePath('.', 'index.html')).toBe('index.html');
    expect(joinRemotePath('/var/www', '')).toBe('/var/www');
  });
});

describe('FtpsConnector serialization', () => {
  it('does not cd into the root and lists the rooted path exactly once', async () => {
    const client = new SerialFakeClient();
    const connector = new FtpsConnector(config, client);
    await connector.connect();
    await connector.testPermissions();

    expect(client.calls).toContain('list:/var/www');
    expect(client.calls.some((call) => call.startsWith('cd'))).toBe(false);
  });

  it('runs listing, downloads and mkdir one task at a time', async () => {
    const client = new SerialFakeClient();
    const connector = new FtpsConnector(config, client);
    await connector.connect();

    const listing = (async () => {
      for await (const _entry of connector.list('/var/www/')) {
        // drain
      }
    })();

    await Promise.all([
      listing,
      connector.download('/var/www//a.txt', path.join(localRoot, 'a.txt')),
      connector.download('/var/www/b.txt', path.join(localRoot, 'b.txt')),
      connector.mkdir('/var/www/newdir'),
    ]);

    expect(client.maxActive).toBe(1);
    expect(client.calls).toContain('download:/var/www/a.txt');
  });

  it('keeps serializing after a failed task', async () => {
    const client = new SerialFakeClient();
    client.failOn = 'bad.txt';
    const connector = new FtpsConnector(config, client);
    await connector.connect();

    await expect(
      connector.download('/var/www/bad.txt', path.join(localRoot, 'bad.txt')),
    ).rejects.toThrow();
    await connector.download('/var/www/a.txt', path.join(localRoot, 'a.txt'));
    expect(client.maxActive).toBe(1);
  });
});
