import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox, SecretBoxError, secretAad } from './secret-box';

const key = randomBytes(32);

describe('SecretBox', () => {
  it('round-trips a secret with matching AAD', () => {
    const box = new SecretBox(key, 3);
    const aad = secretAad('s1', 't1', 'SFTP_PASSWORD');
    const encrypted = box.encrypt('hunter2', aad);
    expect(encrypted.keyVersion).toBe(3);
    expect(encrypted.ciphertext.toString('utf8')).not.toContain('hunter2');
    expect(box.decrypt(encrypted, aad)).toBe('hunter2');
  });

  it('fails on tampered ciphertext', () => {
    const box = new SecretBox(key);
    const aad = 'secret:x:y:z';
    const encrypted = box.encrypt('hunter2', aad);
    encrypted.ciphertext[0] = encrypted.ciphertext[0]! ^ 0xff;
    expect(() => box.decrypt(encrypted, aad)).toThrowError(SecretBoxError);
  });

  it('fails when the AAD does not match', () => {
    const box = new SecretBox(key);
    const encrypted = box.encrypt('hunter2', 'aad-a');
    expect(() => box.decrypt(encrypted, 'aad-b')).toThrowError(SecretBoxError);
  });

  it('rejects a wrong key size', () => {
    expect(() => new SecretBox(Buffer.alloc(16))).toThrowError(/32 bytes/);
  });
});
