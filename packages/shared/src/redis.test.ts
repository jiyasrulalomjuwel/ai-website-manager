import { describe, expect, it } from 'vitest';
import { parseRedisUrl } from './redis';

describe('parseRedisUrl', () => {
  it('parses a plain redis:// URL', () => {
    expect(parseRedisUrl('redis://localhost:6379')).toEqual({
      host: 'localhost',
      port: 6379,
    });
  });

  it('defaults the port to 6379', () => {
    expect(parseRedisUrl('redis://cache.internal')).toEqual({
      host: 'cache.internal',
      port: 6379,
    });
  });

  it('sets TLS for rediss:// URLs', () => {
    expect(parseRedisUrl('rediss://redis.example.com:6380')).toEqual({
      host: 'redis.example.com',
      port: 6380,
      tls: {},
    });
  });

  it('preserves the password and decodes it', () => {
    expect(parseRedisUrl('redis://:p%40ss@localhost:6379')).toEqual({
      host: 'localhost',
      port: 6379,
      password: 'p@ss',
    });
  });

  it('preserves the username', () => {
    expect(parseRedisUrl('redis://app:secret@localhost:6379')).toEqual({
      host: 'localhost',
      port: 6379,
      username: 'app',
      password: 'secret',
    });
  });

  it('omits an empty username', () => {
    const options = parseRedisUrl('redis://:secret@localhost:6379');
    expect(options).not.toHaveProperty('username');
    expect(options.password).toBe('secret');
  });

  it('parses the database index', () => {
    expect(parseRedisUrl('redis://localhost:6379/3')).toEqual({
      host: 'localhost',
      port: 6379,
      db: 3,
    });
  });

  it('parses db 0 explicitly', () => {
    expect(parseRedisUrl('redis://localhost/0')).toMatchObject({ db: 0 });
  });

  it('rejects an unsupported protocol', () => {
    expect(() => parseRedisUrl('http://localhost:6379')).toThrowError(
      /Unsupported Redis URL protocol/,
    );
  });

  it('rejects a malformed URL', () => {
    expect(() => parseRedisUrl('not a url')).toThrowError(/Invalid Redis URL/);
  });
});
