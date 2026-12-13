import { Injectable } from '@nestjs/common';
import { Prisma, type Website, type WebsiteMember, type WebsiteSettings } from '@aiwm/database';
import { capabilitiesFor, AppError, ErrorCodes, normalizeDomain } from '@aiwm/shared';
import { isValidTimezone } from '@aiwm/task-engine';
import { PrismaService } from '../../database/prisma.service.js';
import { TaskQueues } from '../tasks/task-queues.service.js';
import type {
  AddWebsiteMemberInput,
  CreateWebsiteInput,
  ListWebsitesQuery,
  UpdateWebsiteInput,
  UpdateWebsiteSettingsInput,
} from './websites.schemas.js';

const TENANT_ADMIN_ROLES = new Set(['owner', 'admin']);

/** Caller identity used for website-level access checks outside the HTTP guard. */
export interface WebsiteAccessActor {
  userId: string;
  isTenantAdmin: boolean;
}

export function isTenantAdminRole(role: string): boolean {
  return TENANT_ADMIN_ROLES.has(role);
}

export function accessActor(userId: string, role: string): WebsiteAccessActor {
  return { userId, isTenantAdmin: isTenantAdminRole(role) };
}

export const DEFAULT_AUTOMATION_POLICY = {
  maxConcurrentRuns: 1,
  requireApprovalForWrites: true,
  aiEnabled: true,
};

export const DEFAULT_DEPLOYMENT_POLICY = {
  mode: 'REQUIRE_APPROVAL',
  autoDeployCategories: [],
};

const ROLE_RANK: Record<string, number> = { VIEWER: 1, EDITOR: 2, OWNER: 3 };

/**
 * The (tenantId, domain) unique index covers archived websites too, so a
 * duplicate-domain conflict may be caused by an archived row.
 */
const DOMAIN_EXISTS_MESSAGE =
  'A website with this domain already exists in the tenant. An archived website may still hold the domain; restore it first or use a different domain.';

export type WebsiteWithRelations = Website & {
  settings: WebsiteSettings | null;
  _count: { members: number };
};

export type WebsiteMemberWithUser = WebsiteMember & {
  user: { id: string; name: string; email: string; status: string };
};

@Injectable()
export class WebsitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: TaskQueues,
  ) {}

  async list(
    tenantId: string,
    userId: string,
    isTenantAdmin: boolean,
    query: ListWebsitesQuery,
  ): Promise<{ items: WebsiteWithRelations[]; page: number; pageSize: number; total: number }> {
    const where: Prisma.WebsiteWhereInput = {
      tenantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { domain: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(isTenantAdmin ? {} : { members: { some: { userId } } }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.website.findMany({
        where,
        include: { settings: true, _count: { select: { members: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.website.count({ where }),
    ]);

    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async create(tenantId: string, userId: string, input: CreateWebsiteInput): Promise<WebsiteWithRelations> {
    const domain = normalizeDomain(input.domain);
    this.assertPublicHostname(domain);
    if (input.timezone !== undefined) await this.assertTimezone(input.timezone);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const website = await tx.website.create({
          data: {
            tenantId,
            name: input.name,
            domain,
            websiteType: input.websiteType,
            framework: input.framework,
          },
        });
        await tx.websiteSettings.create({
          data: {
            websiteId: website.id,
            timezone: input.timezone ?? 'Asia/Dhaka',
            preferredLanguage: input.preferredLanguage ?? 'en',
            automationPolicy: DEFAULT_AUTOMATION_POLICY,
            deploymentPolicy: DEFAULT_DEPLOYMENT_POLICY,
          },
        });
        await tx.websiteMember.create({
          data: { websiteId: website.id, userId, role: 'OWNER' },
        });
        return tx.website.findUniqueOrThrow({
          where: { id: website.id },
          include: { settings: true, _count: { select: { members: true } } },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(ErrorCodes.WEBSITE_DOMAIN_EXISTS, DOMAIN_EXISTS_MESSAGE, 409);
      }
      throw error;
    }
  }

  async get(tenantId: string, websiteId: string): Promise<WebsiteWithRelations> {
    const website = await this.prisma.website.findFirst({
      where: { id: websiteId, tenantId, deletedAt: null },
      include: { settings: true, _count: { select: { members: true } } },
    });
    if (!website) throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
    return website;
  }

  /**
   * Tenant-scoped access check used by services that are reachable through
   * tenant-level routes (tasks/automations by id). Tenant owners/admins have
   * implicit access; everyone else needs a website membership. Non-members get
   * a 404 so the website's existence is not revealed.
   */
  async assertAccess(
    tenantId: string,
    websiteId: string,
    actor: WebsiteAccessActor,
  ): Promise<WebsiteWithRelations> {
    const website = await this.get(tenantId, websiteId);
    if (actor.isTenantAdmin) return website;
    const member = await this.prisma.websiteMember.findUnique({
      where: { websiteId_userId: { websiteId, userId: actor.userId } },
    });
    if (!member) throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
    return website;
  }

  async update(
    tenantId: string,
    websiteId: string,
    role: string,
    input: UpdateWebsiteInput,
  ): Promise<WebsiteWithRelations> {
    this.assertMinRole(role, 'EDITOR');
    await this.get(tenantId, websiteId);

    const data: Prisma.WebsiteUpdateInput = { ...input };
    if (input.domain) {
      const domain = normalizeDomain(input.domain);
      this.assertPublicHostname(domain);
      data.domain = domain;
    }

    try {
      return await this.prisma.website.update({
        where: { id: websiteId },
        data,
        include: { settings: true, _count: { select: { members: true } } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(ErrorCodes.WEBSITE_DOMAIN_EXISTS, DOMAIN_EXISTS_MESSAGE, 409);
      }
      throw error;
    }
  }

  /**
   * Archives a website and, in the same transaction, disables its schedules
   * and cancels its PENDING/QUEUED runs (history is preserved). Queue jobs are
   * removed best-effort after the commit because Redis is not transactional.
   */
  async archive(tenantId: string, websiteId: string, role: string): Promise<void> {
    this.assertMinRole(role, 'OWNER');
    await this.get(tenantId, websiteId);
    const now = new Date();

    const cancelledRuns = await this.prisma.$transaction(async (tx) => {
      await tx.website.update({
        where: { id: websiteId },
        data: { status: 'ARCHIVED', deletedAt: now },
      });
      await tx.automationSchedule.updateMany({
        where: { websiteId, tenantId, enabled: true },
        data: { enabled: false, pausedReason: 'Website archived' },
      });
      const runs = await tx.taskRun.findMany({
        where: {
          websiteId,
          tenantId,
          executionStatus: { in: ['PENDING', 'QUEUED'] },
        },
        select: { id: true, taskType: true },
      });
      if (runs.length > 0) {
        const runIds = runs.map((run) => run.id);
        await tx.taskRun.updateMany({
          where: { id: { in: runIds }, executionStatus: { in: ['PENDING', 'QUEUED'] } },
          data: {
            executionStatus: 'CANCELLED',
            cancelRequestedAt: now,
            completedAt: now,
          },
        });
        await tx.syncRun.updateMany({
          where: { taskRunId: { in: runIds }, status: 'PENDING' },
          data: { status: 'CANCELLED', finishedAt: now },
        });
      }
      return runs;
    });

    for (const run of cancelledRuns) {
      if (run.taskType === 'SYNC') {
        const syncRun = await this.prisma.syncRun.findFirst({
          where: { taskRunId: run.id },
          orderBy: { startedAt: 'desc' },
        });
        if (syncRun) await this.queues.removeSyncJob(syncRun.id).catch(() => undefined);
      }
      await this.queues.removeTaskJob(run.id).catch(() => undefined);
    }
  }

  /**
   * Restores an archived website. The tenant admin/owner or the website owner
   * may restore it. Schedules disabled by archiving stay disabled; callers
   * must re-enable them explicitly.
   */
  async restore(
    tenantId: string,
    websiteId: string,
    userId: string,
    tenantRole: string,
  ): Promise<{
    ok: true;
    status: 'PAUSED';
    schedulesEnabled: false;
    note: string;
  }> {
    const website = await this.prisma.website.findFirst({
      where: { id: websiteId, tenantId },
    });
    if (!website) throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
    if (!website.deletedAt) {
      throw new AppError(ErrorCodes.CONFLICT, 'Website is not archived', 409);
    }

    if (!isTenantAdminRole(tenantRole)) {
      const member = await this.prisma.websiteMember.findUnique({
        where: { websiteId_userId: { websiteId, userId } },
      });
      // Do not reveal archived websites to non-members.
      if (!member) throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website not found', 404);
      if (member.role !== 'OWNER') {
        throw new AppError(
          ErrorCodes.FORBIDDEN,
          'Only the website owner can restore an archived website',
          403,
        );
      }
    }

    await this.prisma.website.update({
      where: { id: websiteId },
      data: { deletedAt: null, status: 'PAUSED' },
    });

    return {
      ok: true,
      status: 'PAUSED',
      schedulesEnabled: false,
      note: 'Schedules stay disabled after restore; re-enable them in Automations if needed.',
    };
  }

  async getSettings(tenantId: string, websiteId: string): Promise<WebsiteSettings> {
    await this.get(tenantId, websiteId);
    const settings = await this.prisma.websiteSettings.findUnique({ where: { websiteId } });
    if (!settings) throw new AppError(ErrorCodes.WEBSITE_NOT_FOUND, 'Website settings not found', 404);
    return settings;
  }

  async updateSettings(
    tenantId: string,
    websiteId: string,
    role: string,
    input: UpdateWebsiteSettingsInput,
  ): Promise<WebsiteSettings> {
    this.assertMinRole(role, 'EDITOR');
    await this.get(tenantId, websiteId);
    if (input.timezone !== undefined) await this.assertTimezone(input.timezone);
    const data: Prisma.WebsiteSettingsUpdateInput = {};
    if (input.timezone !== undefined) data.timezone = input.timezone;
    if (input.preferredLanguage !== undefined) data.preferredLanguage = input.preferredLanguage;
    if (input.defaultModelProfileId !== undefined) {
      data.defaultModelProfileId = input.defaultModelProfileId;
    }
    if (input.automationPolicy !== undefined) {
      data.automationPolicy = input.automationPolicy as Prisma.InputJsonValue;
    }
    if (input.deploymentPolicy !== undefined) {
      data.deploymentPolicy = input.deploymentPolicy as Prisma.InputJsonValue;
    }
    return this.prisma.websiteSettings.update({ where: { websiteId }, data });
  }

  async listMembers(tenantId: string, websiteId: string): Promise<WebsiteMemberWithUser[]> {
    await this.get(tenantId, websiteId);
    return this.prisma.websiteMember.findMany({
      where: { websiteId },
      include: { user: { select: { id: true, name: true, email: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addMember(
    tenantId: string,
    websiteId: string,
    role: string,
    input: AddWebsiteMemberInput,
  ): Promise<WebsiteMemberWithUser> {
    this.assertMinRole(role, 'OWNER');
    await this.get(tenantId, websiteId);
    const user = await this.prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user) throw new AppError(ErrorCodes.NOT_FOUND, 'No registered user with that email', 404);
    const tenantMembership = await this.prisma.userMembership.findUnique({
      where: { userId_tenantId: { userId: user.id, tenantId } },
    });
    if (!tenantMembership) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'User must be a member of the tenant before receiving website access',
        400,
      );
    }
    return this.prisma.websiteMember.upsert({
      where: { websiteId_userId: { websiteId, userId: user.id } },
      update: { role: input.role },
      create: { websiteId, userId: user.id, role: input.role },
      include: { user: { select: { id: true, name: true, email: true, status: true } } },
    });
  }

  async updateMember(
    tenantId: string,
    websiteId: string,
    actorRole: string,
    memberId: string,
    newRole: string,
  ): Promise<WebsiteMemberWithUser> {
    this.assertMinRole(actorRole, 'OWNER');
    await this.get(tenantId, websiteId);
    return this.prisma.$transaction(async (tx) => {
      // Serialize membership changes per website so two concurrent demotions
      // cannot both observe "more than one owner" and remove the last owner.
      await tx.$queryRaw`SELECT id FROM website_members WHERE website_id = ${websiteId}::uuid FOR UPDATE`;
      const member = await tx.websiteMember.findFirst({ where: { id: memberId, websiteId } });
      if (!member) throw new AppError(ErrorCodes.NOT_FOUND, 'Website member not found', 404);
      if (member.role === 'OWNER' && newRole !== 'OWNER') {
        const owners = await tx.websiteMember.count({
          where: { websiteId, role: 'OWNER' },
        });
        if (owners <= 1) {
          throw new AppError(
            ErrorCodes.CANNOT_REMOVE_LAST_OWNER,
            'The last website owner cannot be demoted',
            409,
          );
        }
      }
      return tx.websiteMember.update({
        where: { id: member.id },
        data: { role: newRole as never },
        include: { user: { select: { id: true, name: true, email: true, status: true } } },
      });
    });
  }

  async removeMember(
    tenantId: string,
    websiteId: string,
    actorRole: string,
    memberId: string,
  ): Promise<void> {
    this.assertMinRole(actorRole, 'OWNER');
    await this.get(tenantId, websiteId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM website_members WHERE website_id = ${websiteId}::uuid FOR UPDATE`;
      const member = await tx.websiteMember.findFirst({ where: { id: memberId, websiteId } });
      if (!member) throw new AppError(ErrorCodes.NOT_FOUND, 'Website member not found', 404);
      if (member.role === 'OWNER') {
        const owners = await tx.websiteMember.count({
          where: { websiteId, role: 'OWNER' },
        });
        if (owners <= 1) {
          throw new AppError(
            ErrorCodes.CANNOT_REMOVE_LAST_OWNER,
            'The last website owner cannot be removed',
            409,
          );
        }
      }
      await tx.websiteMember.delete({ where: { id: member.id } });
    });
  }

  async overview(tenantId: string, websiteId: string) {
    const website = await this.get(tenantId, websiteId);
    const pendingApprovals = 0;
    return {
      website,
      capabilities: capabilitiesFor(website.websiteType),
      stats: {
        tasks: { total: 0, active: 0, failed: 0 },
        findings: { open: 0, bySeverity: {} },
        pendingApprovals,
        upcomingSchedules: [],
        usage: { monthCostUsd: 0 },
      },
    };
  }

  private assertMinRole(actual: string, minimum: string): void {
    if ((ROLE_RANK[actual] ?? 0) < (ROLE_RANK[minimum] ?? 0)) {
      throw new AppError(ErrorCodes.FORBIDDEN, 'Insufficient website role', 403);
    }
  }

  private async assertTimezone(timezone: string): Promise<void> {
    if (!(await isValidTimezone(timezone))) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `Invalid timezone: ${timezone}`, 400);
    }
  }

  private assertPublicHostname(hostname: string): void {
    const allowPrivate = process.env.ALLOW_PRIVATE_WEBSITE_HOSTS === 'true';
    if (allowPrivate) return;
    // Reject every IPv6 literal (bracketed or bare), including private ranges
    // such as [::], [fe80::1] and [fd00::1], which the IPv4 patterns miss.
    if (hostname.includes(':') || hostname.startsWith('[')) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'IPv6 literals are not allowed for websites',
        400,
      );
    }
    const privatePatterns = [
      /^localhost$/i,
      /^127\./,
      /^10\./,
      /^192\.168\./,
      /^172\.(1[6-9]|2\d|3[01])\./,
      /^169\.254\./,
      /^0\.0\.0\.0$/,
      /^\[?::1\]?$/,
    ];
    if (privatePatterns.some((pattern) => pattern.test(hostname))) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        'Private or local hostnames are not allowed for websites',
        400,
      );
    }
  }
}
