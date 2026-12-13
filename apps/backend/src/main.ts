import 'reflect-metadata';
import { config } from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { loadConfig } from '@aiwm/shared';
import { AppModule } from './app.module.js';

config({ path: '../../.env' });
config({ path: '.env' });

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: config.FRONTEND_URL,
    credentials: true,
  });
  app.enableShutdownHooks();

  await app.listen(config.BACKEND_PORT);
  console.log(`Backend listening on http://localhost:${config.BACKEND_PORT}/api/v1`);
}

void bootstrap();
