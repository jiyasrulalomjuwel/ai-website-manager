import { Module } from '@nestjs/common';
import { ConnectionsController } from './connections.controller.js';
import { ConnectionsService } from './connections.service.js';
import { SecretsService } from './secrets.service.js';

@Module({
  controllers: [ConnectionsController],
  providers: [ConnectionsService, SecretsService],
  exports: [ConnectionsService, SecretsService],
})
export class ConnectionsModule {}
