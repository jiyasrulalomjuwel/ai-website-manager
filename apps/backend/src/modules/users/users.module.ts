import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module.js';
import { UsersController } from './users.controller.js';

@Module({
  imports: [TenantsModule],
  controllers: [UsersController],
})
export class UsersModule {}
