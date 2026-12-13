export const WORKER_PROFILES = [
  'scheduler',
  'sync',
  'audit',
  'google',
  'research',
  'agent',
  'deployment',
  'notification',
] as const;

export type WorkerProfile = (typeof WORKER_PROFILES)[number];

/** DI token holding the parsed WORKER_PROFILES value. */
export const WORKER_PROFILE_SET = Symbol('WORKER_PROFILE_SET');

export function parseWorkerProfiles(value: string | undefined): WorkerProfile[] {
  if (!value || value.trim() === '' || value.trim() === 'all') {
    return [...WORKER_PROFILES];
  }
  const requested = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const invalid = requested.filter((part) => !WORKER_PROFILES.includes(part as WorkerProfile));
  if (invalid.length > 0) {
    throw new Error(`Unknown worker profile(s): ${invalid.join(', ')}`);
  }
  return [...new Set(requested)] as WorkerProfile[];
}
