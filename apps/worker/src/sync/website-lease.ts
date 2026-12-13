import { randomUUID } from 'node:crypto';

export const WEBSITE_LOCK_PREFIX = 'lock:website:';

/** Default lease lifetime; refreshed by the heartbeat while the job runs. */
export const DEFAULT_LEASE_TTL_MS = 60_000;
export const DEFAULT_HEARTBEAT_MS = 20_000;

const RELEASE_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
const HEARTBEAT_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end`;

/** Minimal Redis surface used by the lease (ioredis satisfies it structurally). */
export interface LeaseRedis {
  set(
    key: string,
    value: string,
    mode: 'PX',
    ttl: number,
    nx: 'NX',
  ): Promise<'OK' | null>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface WebsiteLeaseHandle {
  key: string;
  token: string;
  release(): Promise<void>;
}

/**
 * Per-website Redis lease used to serialize sync/workspace mutation.
 * Acquire is SET NX PX; a heartbeat extends the TTL while the job runs and
 * release is a compare-and-delete so a stale holder can never delete the
 * lease of a newer owner.
 */
export class WebsiteLease {
  constructor(
    private readonly redis: LeaseRedis,
    private readonly ttlMs = DEFAULT_LEASE_TTL_MS,
    private readonly heartbeatMs = DEFAULT_HEARTBEAT_MS,
  ) {}

  async acquire(websiteId: string): Promise<WebsiteLeaseHandle | null> {
    const key = `${WEBSITE_LOCK_PREFIX}${websiteId}`;
    const token = randomUUID();
    const result = await this.redis.set(key, token, 'PX', this.ttlMs, 'NX');
    if (result !== 'OK') return null;

    const heartbeat = setInterval(() => {
      void this.redis
        .eval(HEARTBEAT_SCRIPT, 1, key, token, this.ttlMs)
        .catch(() => undefined);
    }, this.heartbeatMs);
    heartbeat.unref?.();

    return {
      key,
      token,
      release: async () => {
        clearInterval(heartbeat);
        await this.redis.eval(RELEASE_SCRIPT, 1, key, token).catch(() => undefined);
      },
    };
  }
}
