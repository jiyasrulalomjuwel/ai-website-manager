import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Walks up from a directory until the workspace root (pnpm-workspace.yaml) is
 * found, so relative storage paths resolve consistently no matter which app's
 * directory a process was started from. Falls back to the starting directory.
 */
export function findWorkspaceRoot(start = process.cwd()): string {
  let current = path.resolve(start);
  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(start);
}

export function resolveStoragePath(configuredPath: string, root = findWorkspaceRoot()): string {
  return path.isAbsolute(configuredPath) ? configuredPath : path.resolve(root, configuredPath);
}
