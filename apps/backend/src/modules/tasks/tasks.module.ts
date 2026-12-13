import { Module } from '@nestjs/common';
import { WebsitesModule } from '../websites/websites.module.js';
import { TaskEventsService } from './task-events.service.js';
import { TaskQueuesModule } from './task-queues.module.js';
import { TaskTemplatesService } from './task-templates.service.js';
import {
  TasksController,
  TaskTemplatesController,
  WebsiteTasksController,
} from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

@Module({
  imports: [WebsitesModule, TaskQueuesModule],
  controllers: [TaskTemplatesController, TasksController, WebsiteTasksController],
  providers: [TasksService, TaskTemplatesService, TaskEventsService],
  exports: [TasksService, TaskTemplatesService, TaskEventsService, TaskQueuesModule],
})
export class TasksModule {}
