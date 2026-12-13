import { createHash } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { assertRealPathWithinRoot, PathEscapeError, resolveWithinRoot } from '@aiwm/security';

export interface WorkspacePaths {
  root: string;
  repo: string;
  tmp: string;
  worktrees: string;
}

/** Owns the on-disk layout for a website workspace. All paths derive from UUIDs. */
export class WorkspaceManager {
  constructor(private readonly workspaceRoot: string) {}

  paths(websiteId: string): WorkspacePaths {
    const root = path.resolve(this.workspaceRoot, websiteId);
    return {
      root,
      repo: path.join(root, 'repo'),
      tmp: path.join(root, 'tmp'),
      worktrees: path.join(root, 'worktrees'),
    };
  }

  async ensure(websiteId: string): Promise<WorkspacePaths> {
    const paths = this.paths(websiteId);
    await mkdir(paths.repo, { recursive: true });
    await mkdir(paths.tmp, { recursive: true });
    await mkdir(paths.worktrees, { recursive: true });
    return paths;
  }

  /**
   * Resolves a remote-relative path inside the repository, rejecting lexical
   * escapes and symlink escapes through any existing ancestor.
   */
  resolve(websiteId: string, relativePath: string): string {
    const root = this.paths(websiteId).repo;
    const resolved = resolveWithinRoot(root, relativePath);
    const ancestor = nearestExistingAncestor(resolved);
    if (ancestor) {
      try {
        assertRealPathWithinRoot(root, ancestor);
      } catch (error) {
        if (error instanceof PathEscapeError) throw error;
        // The repository root itself may not exist yet; the lexical check above stands.
      }
    }
    return resolved;
  }

  async usageBytes(websiteId: string): Promise<bigint> {
    const root = this.paths(websiteId).root;
    let total = 0n;
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      let entries;
      try {
        entries = await import('node:fs/promises').then((fs) => fs.readdir(dir, { withFileTypes: true }));
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else {
          const info = await stat(full).catch(() => null);
          if (info) total += BigInt(info.size);
        }
      }
    }
    return total;
  }

  async cleanTmp(websiteId: string): Promise<void> {
    await rm(this.paths(websiteId).tmp, { recursive: true, force: true });
    await mkdir(this.paths(websiteId).tmp, { recursive: true });
  }
}

/** Returns the real path of the nearest ancestor that exists, or null at the filesystem root. */
function nearestExistingAncestor(target: string): string | null {
  let current = target;
  while (true) {
    try {
      return realpathSync(current);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

export function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}
