import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@aiwm/database';
import { PrismaClient as PrismaClientCtor } from '@aiwm/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadConfig } from '@aiwm/shared';

@Injectable()
export class PrismaService extends PrismaClientCtor implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const { DATABASE_URL } = loadConfig();
    super({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

export type { PrismaClient };
