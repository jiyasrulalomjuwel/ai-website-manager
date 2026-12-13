import { Global, Module, type FactoryProvider } from '@nestjs/common';
import { SecretBox, SecretStore } from '@aiwm/security';
import type { AppConfig } from '@aiwm/shared';
import { APP_CONFIG } from '../config/config.module.js';
import { PrismaService } from '../database/prisma.service.js';

export const SECRET_STORE = Symbol('SECRET_STORE');

const secretStoreProvider: FactoryProvider<SecretStore> = {
  provide: SECRET_STORE,
  inject: [PrismaService, APP_CONFIG],
  useFactory: (prisma: PrismaService, config: AppConfig) =>
    new SecretStore(
      prisma,
      SecretBox.fromBase64(config.SECRET_ENCRYPTION_KEY, config.SECRET_KEY_VERSION),
    ),
};

@Global()
@Module({
  providers: [secretStoreProvider],
  exports: [SECRET_STORE],
})
export class SecretsModule {}
