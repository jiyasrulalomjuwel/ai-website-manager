import type { PrismaClient, Secret } from '@aiwm/database';
import { SecretBox, secretAad } from './secret-box';

/**
 * Prisma-backed encrypted secret storage. The plaintext only exists in memory
 * for the duration of an operation; it is never returned by the API layer.
 */
export class SecretStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly box: SecretBox,
  ) {}

  async create(tenantId: string, kind: string, plaintext: string): Promise<Secret> {
    const id = crypto.randomUUID();
    const encrypted = this.box.encrypt(plaintext, secretAad(id, tenantId, kind));
    return this.prisma.secret.create({
      data: {
        id,
        tenantId,
        kind,
        ciphertext: new Uint8Array(encrypted.ciphertext),
        iv: new Uint8Array(encrypted.iv),
        authTag: new Uint8Array(encrypted.authTag),
        keyVersion: encrypted.keyVersion,
      },
    });
  }

  async read(secretId: string): Promise<{ secret: Secret; plaintext: string }> {
    const secret = await this.prisma.secret.findUnique({ where: { id: secretId } });
    if (!secret) throw new Error(`Secret not found: ${secretId}`);
    const plaintext = this.box.decrypt(
      {
        ciphertext: Buffer.from(secret.ciphertext),
        iv: Buffer.from(secret.iv),
        authTag: Buffer.from(secret.authTag),
        keyVersion: secret.keyVersion,
      },
      secretAad(secret.id, secret.tenantId, secret.kind),
    );
    return { secret, plaintext };
  }

  async replace(secretId: string, plaintext: string): Promise<Secret> {
    const secret = await this.prisma.secret.findUnique({ where: { id: secretId } });
    if (!secret) throw new Error(`Secret not found: ${secretId}`);
    const encrypted = this.box.encrypt(
      plaintext,
      secretAad(secret.id, secret.tenantId, secret.kind),
    );
    return this.prisma.secret.update({
      where: { id: secretId },
      data: {
        ciphertext: new Uint8Array(encrypted.ciphertext),
        iv: new Uint8Array(encrypted.iv),
        authTag: new Uint8Array(encrypted.authTag),
        keyVersion: encrypted.keyVersion,
        rotatedAt: new Date(),
      },
    });
  }

  async delete(secretId: string): Promise<void> {
    await this.prisma.secret.deleteMany({ where: { id: secretId } });
  }
}
