import { Injectable } from '@nestjs/common';
import { GitManager } from '@aiwm/site-sync';
import { AppError, ErrorCodes } from '@aiwm/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { WebsitesService } from '../websites/websites.service.js';

const GIT_REF_PATTERN = /^[A-Za-z0-9._/-]+$/;
const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const MAX_GIT_REF_LENGTH = 256;
const MAX_GIT_LOG_LIMIT = 100;

/**
 * Accepts only HEAD, a full 40-hex SHA, or a branch/tag-like ref made of safe
 * characters. Rejects option-looking values so user input can never become a
 * git flag (e.g. `--output=/path`).
 */
export function normalizeGitRef(ref: string | undefined, fallback?: string): string | undefined {
  if (ref === undefined) return fallback;
  const invalid = (): never => {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `Invalid git ref: ${ref}`, 400);
  };
  if (!ref || ref.length > MAX_GIT_REF_LENGTH) invalid();
  if (ref.startsWith('-') || ref !== ref.trim()) invalid();
  if (ref === 'HEAD' || GIT_SHA_PATTERN.test(ref) || GIT_REF_PATTERN.test(ref)) return ref;
  return invalid();
}

/** Clamps the git log page size to 1..100 and rejects non-numeric input. */
export function clampGitLogLimit(limit: number): number {
  if (!Number.isFinite(limit)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, 'limit must be a number', 400);
  }
  return Math.min(MAX_GIT_LOG_LIMIT, Math.max(1, Math.trunc(limit)));
}

@Injectable()
export class WorkspacesService {
  private readonly git = new GitManager();

  constructor(
    private readonly prisma: PrismaService,
    private readonly websites: WebsitesService,
  ) {}

  async get(tenantId: string, websiteId: string) {
    await this.websites.get(tenantId, websiteId);
    const workspace = await this.prisma.workspace.findUnique({
      where: { websiteId },
      include: { repository: true },
    });
    if (!workspace) {
      throw new AppError(
        ErrorCodes.NOT_FOUND,
        'Workspace is not initialized yet. Run an initial synchronization first.',
        404,
      );
    }
    const repoPath = workspace.repository?.repositoryPath ?? `${workspace.localPath}/repo`;
    const gitStatus = await this.git.status(repoPath).catch(() => null);
    return {
      id: workspace.id,
      workspaceId: workspace.id,
      websiteId: workspace.websiteId,
      // Never expose the absolute server path to API readers.
      displayPath: `workspaces/${workspace.websiteId}`,
      status: workspace.status,
      diskUsageBytes: workspace.diskUsageBytes.toString(),
      lastUsedAt: workspace.lastUsedAt,
      repository: workspace.repository
        ? {
            id: workspace.repository.id,
            path: workspace.repository.repositoryPath,
            branch: workspace.repository.currentBranch,
            lastCommitHash: workspace.repository.lastCommitHash,
          }
        : null,
      gitStatus,
    };
  }

  async gitLog(tenantId: string, websiteId: string, limit = 20) {
    const repoPath = await this.requireRepoPath(tenantId, websiteId);
    return this.git.log(repoPath, clampGitLogLimit(limit));
  }

  async gitDiff(tenantId: string, websiteId: string, from?: string, to?: string) {
    const repoPath = await this.requireRepoPath(tenantId, websiteId);
    const fromRef = normalizeGitRef(from);
    const toRef = normalizeGitRef(to, 'HEAD')!;
    const diff = await this.git.diff(repoPath, fromRef, toRef);
    return { diff };
  }

  private async requireRepoPath(tenantId: string, websiteId: string): Promise<string> {
    await this.websites.get(tenantId, websiteId);
    const repository = await this.prisma.gitRepository.findUnique({ where: { websiteId } });
    if (!repository) {
      throw new AppError(
        ErrorCodes.NOT_FOUND,
        'No Git repository yet. Run an initial synchronization first.',
        404,
      );
    }
    return repository.repositoryPath;
  }
}
