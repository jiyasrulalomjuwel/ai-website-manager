import { realpathSync } from 'node:fs';
import path from 'node:path';

export class PathEscapeError extends Error {
  readonly code = 'PATH_ESCAPE';

  constructor(public readonly attemptedPath: string) {
    super(`Path escapes the allowed root: ${attemptedPath}`);
    this.name = 'PathEscapeError';
  }
}

/**
 * Resolves a relative path inside a root directory, rejecting absolute paths,
 * parent traversal, NUL bytes and Windows separators used to sneak past checks.
 */
export function resolveWithinRoot(root: string, relativePath: string): string {
  if (!relativePath || relativePath.includes('\0')) throw new PathEscapeError(relativePath);
  if (path.isAbsolute(relativePath)) throw new PathEscapeError(relativePath);

  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.split('/').includes('..')) throw new PathEscapeError(relativePath);

  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, normalized);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new PathEscapeError(relativePath);
  }
  return resolved;
}

/**
 * Verifies that an existing target (after following symlinks) is still inside
 * the root. Use after resolveWithinRoot for anything that touches the filesystem.
 */
export function assertRealPathWithinRoot(root: string, target: string): string {
  const realRoot = realpathSync(root);
  const realTarget = realpathSync(target);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    throw new PathEscapeError(target);
  }
  return realTarget;
}
