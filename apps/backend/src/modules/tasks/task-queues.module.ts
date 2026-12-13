import { Module } from '@nestjs/common';
import { TaskQueues } from './task-queues.service.js';

/**
 * Standalone queue-producer module so both the task/automation modules and the
 * website module (archive cascade) can enqueue and remove jobs without
 * creating a circular module dependency.
 */
@Module({
  providers: [TaskQueues],
  exports: [TaskQueues],
})
export class TaskQueuesModule {}
