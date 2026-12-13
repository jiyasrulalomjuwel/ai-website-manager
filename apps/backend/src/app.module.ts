import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WebsitesModule } from './modules/websites/websites.module.js';
import { ConnectionsModule } from './modules/connections/connections.module.js';
import { SyncModule } from './modules/sync/sync.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { AutomationsModule } from './modules/automations/automations.module.js';
import { RequestIdMiddleware } from './common/request-id.middleware.js';
import { AllExceptionsFilter } from './common/http-exception.filter.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    HealthModule,
    AuthModule,
    TenantsModule,
    RolesModule,
    UsersModule,
    WebsitesModule,
    ConnectionsModule,
    SyncModule,
    WorkspacesModule,
    TasksModule,
    AutomationsModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, cookieParser()).forRoutes('{*path}');
  }
}
