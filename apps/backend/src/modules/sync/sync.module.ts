import { Module } from '@nestjs/common';
import { WebsitesModule } from '../websites/websites.module.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';
import { SyncQueue } from './sync.queue.js';

@Module({
  imports: [WebsitesModule],
  controllers: [SyncController],
  providers: [SyncService, SyncQueue],
  exports: [SyncService],
})
export class SyncModule {}
