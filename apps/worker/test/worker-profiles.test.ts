import { describe, expect, it } from 'vitest';
import { parseWorkerProfiles, WORKER_PROFILES } from '../src/config/worker-profiles.js';

describe('parseWorkerProfiles', () => {
  it('returns every profile for empty or "all"', () => {
    expect(parseWorkerProfiles(undefined)).toEqual([...WORKER_PROFILES]);
    expect(parseWorkerProfiles('all')).toEqual([...WORKER_PROFILES]);
  });

  it('parses a comma-separated list and deduplicates', () => {
    expect(parseWorkerProfiles('sync, agent,sync')).toEqual(['sync', 'agent']);
  });

  it('rejects unknown profiles', () => {
    expect(() => parseWorkerProfiles('sync,nope')).toThrowError(/Unknown worker profile/);
  });
});
