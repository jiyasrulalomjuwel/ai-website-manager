import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  assertRealPathWithinRoot,
  PathEscapeError,
  resolveWithinRoot,
} from './path-jail';

const root = mkdtempSync(path.join(tmpdir(), 'aiwm-jail-'));

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('resolveWithinRoot', () => {
  it.each(['file.txt', 'nested/dir/file.txt', './file.txt'])('allows %s', (input) => {
      expect(resolveWithinRoot(root, input).startsWith(path.resolve(root))).toBe(true);
    },
  );

  it.each([
    '../etc/passwd',
    'nested/../../escape',
    'a/../b.txt',
    '/etc/passwd',
    '..\\windows\\system32',
    '',
    'nul\0byte',
  ])('rejects %s', (input) => {
    expect(() => resolveWithinRoot(root, input)).toThrowError(PathEscapeError);
  });
});

describe('assertRealPathWithinRoot', () => {
  it('rejects a symlink that points outside the root', () => {
    const inside = path.join(root, 'inside');
    mkdirSync(inside, { recursive: true });
    const link = path.join(inside, 'escape-link');
    symlinkSync('/etc', link);
    expect(() => assertRealPathWithinRoot(root, link)).toThrowError(PathEscapeError);
  });

  it('accepts a regular file inside the root', () => {
    const file = path.join(root, 'ok.txt');
    writeFileSync(file, 'ok');
    expect(assertRealPathWithinRoot(root, file)).toBe(file);
  });
});
