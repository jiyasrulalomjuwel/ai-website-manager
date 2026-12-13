import { Inject, Injectable } from '@nestjs/common';
import { SecretBox, SecretStore } from '@aiwm/security';
import type { AppConfig } from '@aiwm/shared';
import { APP_CONFIG } from '../../config/config.module.js';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class SecretsService {
  private readonly store: SecretStore;

  constructor(prisma: PrismaService, @Inject(APP_CONFIG) config: AppConfig) {
    this.store = new SecretStore(
      prisma,
      SecretBox.fromBase64(config.SECRET_ENCRYPTION_KEY, config.SECRET_KEY_VERSION),
    );
  }

  create(tenantId: string, kind: string, plaintext: string) {
    return this.store.create(tenantId, kind, plaintext);
  }

  read(secretId: string) {
    return this.store.read(secretId);
  }

  replace(secretId: string, plaintext: string) {
    return this.store.replace(secretId, plaintext);
  }

  remove(secretId: string) {
    return this.store.delete(secretId);
  }
}
