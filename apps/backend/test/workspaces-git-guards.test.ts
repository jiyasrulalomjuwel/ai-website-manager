import { describe, expect, it } from 'vitest';
import {
  clampGitLogLimit,
  normalizeGitRef,
} from '../src/modules/workspaces/workspaces.service.js';

describe('normalizeGitRef', () => {
  it('accepts HEAD, full SHAs and safe branch names', () => {
    expect(normalizeGitRef('HEAD')).toBe('HEAD');
    expect(normalizeGitRef('a'.repeat(40))).toBe('a'.repeat(40));
    expect(normalizeGitRef('main')).toBe('main');
    expect(normalizeGitRef('feature/sync-engine')).toBe('feature/sync-engine');
    expect(normalizeGitRef('origin/main..main')).toBe('origin/main..main');
    expect(normalizeGitRef('v1.2.3')).toBe('v1.2.3');
  });

  it('uses the fallback only when the value is absent', () => {
    expect(normalizeGitRef(undefined, 'HEAD')).toBe('HEAD');
    expect(normalizeGitRef(undefined)).toBeUndefined();
  });

  it.each([
    '--output=/tmp/pwned',
    '-n1',
    '--help',
    'main; rm -rf /',
    'main with space',
    'main:../../etc/passwd',
    '',
    ' main',
    'main ',
  ])('rejects %j', (ref) => {
    expect(() => normalizeGitRef(ref)).toThrowError(/Invalid git ref/);
  });
});

describe('clampGitLogLimit', () => {
  it('clamps to 1..100', () => {
    expect(clampGitLogLimit(0)).toBe(1);
    expect(clampGitLogLimit(-5)).toBe(1);
    expect(clampGitLogLimit(20)).toBe(20);
    expect(clampGitLogLimit(20.9)).toBe(20);
    expect(clampGitLogLimit(101)).toBe(100);
  });

  it('rejects NaN and non-finite values', () => {
    expect(() => clampGitLogLimit(Number.NaN)).toThrowError(/limit must be a number/);
    expect(() => clampGitLogLimit(Number.POSITIVE_INFINITY)).toThrowError(/limit must be a number/);
  });
});
