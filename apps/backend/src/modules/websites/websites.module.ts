import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { WebsiteAccessGuard } from '../../common/guards/website-access.guard.js';
import { TaskQueuesModule } from '../tasks/task-queues.module.js';
import { WebsiteRestoreController, WebsitesController } from './websites.controller.js';
import { WebsitesService } from './websites.service.js';

@Module({
  imports: [TaskQueuesModule],
  controllers: [WebsitesController, WebsiteRestoreController],
  providers: [WebsitesService, { provide: APP_GUARD, useClass: WebsiteAccessGuard }],
  exports: [WebsitesService],
})
export class WebsitesModule {}
