import ignore from 'ignore';

/** Always-on exclusions: secrets, dumps, caches, logs and VCS internals. */
export const MANDATORY_EXCLUDES = [
  '.env',
  '.env*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa*',
  '*.sql',
  '*.sql.gz',
  '*.dump',
  '.git/',
  'node_modules/',
  '.cache/',
  'cache/',
  '*.log',
  '*.zip',
  '*.tar',
  '*.tar.gz',
  '*.tgz',
  '*.bak',
  'core.*',
  '*.core',
];

/** Default noise exclusions the user may re-enable per website. */
export const DEFAULT_NOISE_EXCLUDES = [
  'wp-content/uploads/',
  'wp-content/cache/',
  '*.min.js.map',
  '*.map',
  '**/thumbs/',
  '**/tmp/',
];

export interface ExclusionMatcher {
  ignores(relativePath: string): boolean;
}

/**
 * Builds the exclusion matcher. Mandatory security excludes are evaluated as a
 * separate hard gate, so a user pattern such as `!.env` can never re-include a
 * secret. Case variants (`.ENV`, `KEY.PEM`) are covered by matching the
 * lower-cased path against the mandatory rules as well.
 */
export function createExclusionMatcher(userPatterns: string[] = []): ExclusionMatcher {
  const mandatory = ignore().add(MANDATORY_EXCLUDES);
  const optional = ignore().add([...DEFAULT_NOISE_EXCLUDES, ...userPatterns]);

  return {
    ignores(relativePath: string): boolean {
      const normalized = relativePath.replace(/\\/g, '/');
      return (
        mandatory.ignores(normalized) ||
        mandatory.ignores(normalized.toLowerCase()) ||
        optional.ignores(normalized)
      );
    },
  };
}

export function isExcluded(matcher: ExclusionMatcher, relativePath: string): boolean {
  return matcher.ignores(relativePath);
}
