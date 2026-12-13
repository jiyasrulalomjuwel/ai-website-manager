import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { afterAll, describe, expect, it } from 'vitest';
import { GitManager } from './git';

const root = mkdtempSync(path.join(tmpdir(), 'aiwm-git-'));

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('GitManager', () => {
  it('initializes a nested repository instead of committing into the parent', async () => {
    const parent = path.join(root, 'parent');
    const child = path.join(parent, 'child');
    mkdirSync(parent, { recursive: true });
    await simpleGit(parent).init();
    writeFileSync(path.join(parent, 'parent.txt'), 'parent');
    await simpleGit(parent).add(['-A']);
    await simpleGit(parent).commit('parent commit');

    const manager = new GitManager();
    await manager.init(child);
    writeFileSync(path.join(child, 'child.txt'), 'child');
    const commit = await manager.commitAll(child, 'child commit');

    expect(commit).toBeTruthy();
    expect(commit!.filesChanged).toBe(2); // .gitignore baseline + child.txt

    const parentLog = await simpleGit(parent).log();
    expect(parentLog.all).toHaveLength(1);
    expect(parentLog.all[0]!.message).toBe('parent commit');

    const childLog = await simpleGit(child).log();
    expect(childLog.all[0]!.message).toBe('child commit');
    expect(childLog.all[0]!.author_name).toBe('AI Website Manager');
  });

  it('is idempotent when the repository already exists', async () => {
    const repo = path.join(root, 'idempotent');
    const manager = new GitManager();
    await manager.init(repo);
    await manager.init(repo);
    writeFileSync(path.join(repo, 'a.txt'), 'a');
    const commit = await manager.commitAll(repo, 'first');
    expect(commit).toBeTruthy();
    const second = await manager.commitAll(repo, 'second');
    expect(second).toBeNull();
  });
});
