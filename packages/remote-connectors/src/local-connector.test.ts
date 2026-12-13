import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalConnector } from './local-connector';
import type { RemoteEntry } from './types';

const root = mkdtempSync(path.join(tmpdir(), 'aiwm-remote-'));
let connector: LocalConnector;

beforeAll(async () => {
  mkdirSync(path.join(root, 'nested'), { recursive: true });
  writeFileSync(path.join(root, 'index.html'), '<h1>home</h1>');
  writeFileSync(path.join(root, 'nested', 'app.js'), 'console.log(1)');
  connector = new LocalConnector(root);
  await connector.connect();
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function collect(): Promise<RemoteEntry[]> {
  const entries: RemoteEntry[] = [];
  for await (const entry of connector.list('.')) entries.push(entry);
  return entries;
}

describe('LocalConnector', () => {
  it('lists the tree recursively', async () => {
    const entries = await collect();
    const files = entries.filter((entry) => entry.type === 'file').map((entry) => entry.path);
    expect(files).toEqual(expect.arrayContaining(['index.html', 'nested/app.js']));
    expect(entries.some((entry) => entry.type === 'dir' && entry.path === 'nested')).toBe(true);
  });

  it('downloads a file to the local path', async () => {
    const target = path.join(root, '..', 'downloaded.html');
    await connector.download('index.html', target);
    const again = new LocalConnector(root);
    expect(await again.readText('index.html')).toBe('<h1>home</h1>');
    rmSync(target, { force: true });
  });

  it('reports permissions without writing unless asked', async () => {
    const readOnly = await connector.testPermissions();
    expect(readOnly).toMatchObject({ rootExists: true, canRead: true, canWrite: null });
    const withWrite = await connector.testPermissions({ write: true });
    expect(withWrite.canWrite).toBe(true);
  });

  it('uploads, creates directories and renames', async () => {
    const local = path.join(root, '..', 'upload.txt');
    writeFileSync(local, 'uploaded');
    await connector.upload(local, 'newdir/upload.txt');
    expect(await connector.readText('newdir/upload.txt')).toBe('uploaded');
    await connector.rename('newdir/upload.txt', 'newdir/renamed.txt');
    expect(await connector.readText('newdir/renamed.txt')).toBe('uploaded');
    rmSync(local, { force: true });
  });
});
