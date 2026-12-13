import 'reflect-metadata';
import { config } from 'dotenv';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

config({ path: '../../.env' });
config({ path: '.env' });

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  new Logger('Worker').log('Worker started (task + sync consumers + no-op scheduler queue)');
}

void bootstrap();
