import { Module } from '@nestjs/common';
import type { AppConfig } from '@aiwm/shared';
import { ConfigModule, APP_CONFIG } from './config/config.module.js';
import { parseWorkerProfiles, WORKER_PROFILE_SET } from './config/worker-profiles.js';
import { DatabaseModule } from './database/database.module.js';
import { SecretsModule } from './secrets/secrets.module.js';
import { QueueService } from './queue/queue.service.js';
import { SyncWorkerService } from './sync/sync.worker.js';
import { SyncRunSweeperService } from './sync/sync-run-sweeper.js';
import { TaskWorkerService } from './tasks/task.worker.js';

@Module({
  imports: [ConfigModule, DatabaseModule, SecretsModule],
  providers: [
    {
      provide: WORKER_PROFILE_SET,
      useFactory: (config: AppConfig) => parseWorkerProfiles(config.WORKER_PROFILES),
      inject: [APP_CONFIG],
    },
    QueueService,
    TaskWorkerService,
    SyncWorkerService,
    SyncRunSweeperService,
  ],
})
export class WorkerModule {}
