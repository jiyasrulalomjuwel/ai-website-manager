import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma, type TaskCategory, type TaskTemplate } from '@aiwm/database';
import { DEFAULT_EXECUTION_POLICY } from '@aiwm/task-engine';
import { PrismaService } from '../../database/prisma.service.js';

interface BuiltInTaskTemplate {
  slug: string;
  name: string;
  taskCategory: TaskCategory;
  description: string;
  requiredCapabilities: string[];
}

/**
 * Built-in templates seeded at boot. Required capabilities are website
 * capability flags from `@aiwm/shared` `capabilitiesFor`.
 */
export const BUILT_IN_TASK_TEMPLATES: readonly BuiltInTaskTemplate[] = [
  {
    slug: 'sync-remote',
    name: 'Remote Sync',
    taskCategory: 'SYNC',
    description: 'Synchronize website source files from the configured remote connection.',
    requiredCapabilities: ['supportsSourceSync'],
  },
  {
    slug: 'seo-audit',
    name: 'SEO Audit',
    taskCategory: 'SEO_AUDIT',
    description: 'Audit metadata, headings, canonical tags and links for SEO issues.',
    requiredCapabilities: [],
  },
  {
    slug: 'ui-audit',
    name: 'UI Audit',
    taskCategory: 'UI_AUDIT',
    description: 'Capture screenshots and review layout, accessibility and visual regressions.',
    requiredCapabilities: ['supportsUiAudit'],
  },
  {
    slug: 'analytics-report',
    name: 'Analytics Report',
    taskCategory: 'ANALYTICS',
    description: 'Summarize traffic and conversion metrics for the website.',
    requiredCapabilities: [],
  },
  {
    slug: 'price-monitor',
    name: 'Price Monitor',
    taskCategory: 'PRICE_MONITORING',
    description: 'Track product prices and surface significant changes for review.',
    requiredCapabilities: ['supportsProductLibrary'],
  },
  {
    slug: 'custom-task',
    name: 'Custom Task',
    taskCategory: 'CUSTOM',
    description: 'General instruction executed by the agent in the website workspace.',
    requiredCapabilities: [],
  },
];

@Injectable()
export class TaskTemplatesService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.seedBuiltInTemplates();
  }

  /** Idempotent: upsert by slug so repeated boots never duplicate templates. */
  async seedBuiltInTemplates(): Promise<void> {
    const executionPolicy = DEFAULT_EXECUTION_POLICY as unknown as Prisma.InputJsonValue;
    for (const template of BUILT_IN_TASK_TEMPLATES) {
      await this.prisma.taskTemplate.upsert({
        where: { slug: template.slug },
        update: {
          name: template.name,
          taskCategory: template.taskCategory,
          description: template.description,
          requiredCapabilities: template.requiredCapabilities,
          defaultExecutionPolicy: executionPolicy,
          enabled: true,
        },
        create: {
          slug: template.slug,
          name: template.name,
          taskCategory: template.taskCategory,
          description: template.description,
          requiredCapabilities: template.requiredCapabilities,
          defaultExecutionPolicy: executionPolicy,
          defaultPermissions: {},
        },
      });
    }
  }

  async list(): Promise<TaskTemplate[]> {
    return this.prisma.taskTemplate.findMany({
      where: { enabled: true },
      orderBy: [{ taskCategory: 'asc' }, { name: 'asc' }],
    });
  }

  async getById(id: string): Promise<TaskTemplate | null> {
    return this.prisma.taskTemplate.findFirst({ where: { id, enabled: true } });
  }

  async getBySlug(slug: string): Promise<TaskTemplate | null> {
    return this.prisma.taskTemplate.findFirst({ where: { slug, enabled: true } });
  }
}
