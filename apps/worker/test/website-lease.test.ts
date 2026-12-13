import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebsiteLease, type LeaseRedis } from '../src/sync/website-lease.js';

class FakeLeaseRedis implements LeaseRedis {
  readonly store = new Map<string, string>();

  async set(
    key: string,
    value: string,
    _mode: 'PX',
    _ttl: number,
    _nx: 'NX',
  ): Promise<'OK' | null> {
    if (this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }

  async eval(
    _script: string,
    _numKeys: number,
    ...args: (string | number)[]
  ): Promise<unknown> {
    const [key, token] = args;
    if (this.store.get(String(key)) !== String(token)) return 0;
    if (args.length >= 3) return 1; // heartbeat: TTL extension is a no-op in the fake
    this.store.delete(String(key));
    return 1;
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('WebsiteLease', () => {
  it('acquires the lock and releases it with compare-and-delete', async () => {
    const redis = new FakeLeaseRedis();
    const lease = new WebsiteLease(redis);

    const handle = await lease.acquire('website-1');
    expect(handle).not.toBeNull();
    expect(redis.store.has('lock:website:website-1')).toBe(true);

    await handle!.release();
    expect(redis.store.has('lock:website:website-1')).toBe(false);
  });

  it('returns null while another holder owns the lease', async () => {
    const redis = new FakeLeaseRedis();
    const lease = new WebsiteLease(redis);

    const first = await lease.acquire('website-1');
    expect(first).not.toBeNull();
    expect(await lease.acquire('website-1')).toBeNull();

    await first!.release();
    expect(await lease.acquire('website-1')).not.toBeNull();
  });

  it('never releases a newer holder with a stale token', async () => {
    const redis = new FakeLeaseRedis();
    const lease = new WebsiteLease(redis);

    const stale = await lease.acquire('website-1');
    redis.store.delete('lock:website:website-1'); // simulate TTL expiry
    const fresh = await lease.acquire('website-1');

    await stale!.release();
    expect(redis.store.get('lock:website:website-1')).toBe(fresh!.token);
    await fresh!.release();
  });

  it('stops the heartbeat timer on release', async () => {
    vi.useFakeTimers();
    const redis = new FakeLeaseRedis();
    const lease = new WebsiteLease(redis, 60_000, 20_000);

    const handle = await lease.acquire('website-1');
    expect(vi.getTimerCount()).toBe(1);
    await handle!.release();
    expect(vi.getTimerCount()).toBe(0);
  });
});
