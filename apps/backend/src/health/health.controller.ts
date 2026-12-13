import { Controller, Get } from '@nestjs/common';
import { AppError } from '@aiwm/shared';
import { Public } from '../common/decorators/metadata.decorators.js';
import { PrismaService } from '../database/prisma.service.js';

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface ReadinessResponse {
  status: 'ready';
  checks: { database: 'ok' };
}

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Liveness: the process is up and serving requests. */
  @Get()
  check(): HealthResponse {
    return {
      status: 'ok',
      service: 'backend',
      version: '0.1.0',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Readiness: dependencies are reachable. A failed database check returns a
   * 503 through the standard error envelope, with the readiness detail in
   * `error.details`.
   */
  @Get('ready')
  async ready(): Promise<ReadinessResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', 'Database is not reachable', 503, {
        status: 'not_ready',
        checks: { database: 'error' },
      });
    }
    return { status: 'ready', checks: { database: 'ok' } };
  }
}
