import { Module } from '@nestjs/common';
import { WebsitesModule } from '../websites/websites.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { AutomationsService } from './automations.service.js';
import { SchedulerService } from './scheduler.service.js';
import {
  AutomationsController,
  WebsiteAutomationsController,
} from './automations.controller.js';

@Module({
  imports: [WebsitesModule, TasksModule],
  controllers: [AutomationsController, WebsiteAutomationsController],
  providers: [AutomationsService, SchedulerService],
  exports: [AutomationsService, SchedulerService],
})
export class AutomationsModule {}
