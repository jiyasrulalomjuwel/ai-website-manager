import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface EncryptedSecret {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

export class SecretBoxError extends Error {
  readonly code = 'SECRET_DECRYPT_FAILED';
}

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

/** AES-256-GCM envelope encryption for credentials at rest. */
export class SecretBox {
  private readonly key: Buffer;

  constructor(key: Buffer, private readonly keyVersion = 1) {
    if (key.length !== KEY_BYTES) {
      throw new Error(`Secret key must be ${KEY_BYTES} bytes (got ${key.length})`);
    }
    this.key = key;
  }

  static fromBase64(encodedKey: string, keyVersion = 1): SecretBox {
    return new SecretBox(Buffer.from(encodedKey, 'base64'), keyVersion);
  }

  encrypt(plaintext: string, aad: string): EncryptedSecret {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      ciphertext,
      iv,
      authTag: cipher.getAuthTag(),
      keyVersion: this.keyVersion,
    };
  }

  decrypt(secret: EncryptedSecret, aad: string): string {
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, secret.iv);
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(secret.authTag);
      return Buffer.concat([decipher.update(secret.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new SecretBoxError('Unable to decrypt secret (wrong key, AAD or tampered payload)');
    }
  }
}

/** Canonical AAD for a stored secret row. */
export function secretAad(secretId: string, tenantId: string, kind: string): string {
  return `secret:${secretId}:${tenantId}:${kind}`;
}
