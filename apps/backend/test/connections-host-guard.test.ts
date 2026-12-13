import { describe, expect, it } from 'vitest';
import {
  assertHostAllowed,
  isPrivateAddress,
  PrivateHostBlockedError,
} from '../src/modules/connections/host-guard.js';
import { sanitizeConnectionError } from '../src/modules/connections/connections.service.js';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
  ])('blocks %s', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe('assertHostAllowed', () => {
  it('rejects private hosts by default', async () => {
    await expect(assertHostAllowed('127.0.0.1', 22, false)).rejects.toBeInstanceOf(
      PrivateHostBlockedError,
    );
    await expect(assertHostAllowed('localhost', 22, false)).rejects.toBeInstanceOf(
      PrivateHostBlockedError,
    );
  });

  it('allows private hosts when explicitly configured', async () => {
    await expect(assertHostAllowed('127.0.0.1', 22, true)).resolves.toBeUndefined();
  });

  it('warns for non-standard ports but still allows them', async () => {
    const warnings: string[] = [];
    await assertHostAllowed('8.8.8.8', 2222, false, { warn: (message) => warnings.push(message) });
    expect(warnings[0]).toMatch(/non-standard port/);
  });
});

describe('sanitizeConnectionError', () => {
  const connection = { hostname: 'sftp.example.com', username: 'deploy' };

  it('redacts host, username and credential-looking values', () => {
    const sanitized = sanitizeConnectionError(
      'AUTH_FAILED: deploy@sftp.example.com password=hunter2',
      connection,
    );
    expect(sanitized).not.toContain('deploy');
    expect(sanitized).not.toContain('sftp.example.com');
    expect(sanitized).not.toContain('hunter2');
  });

  it('caps the persisted message at 500 characters', () => {
    expect(sanitizeConnectionError('x'.repeat(1_000), connection)).toHaveLength(500);
  });
});
