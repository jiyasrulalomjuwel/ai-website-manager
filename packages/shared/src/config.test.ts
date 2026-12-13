import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const PRODUCTION_SECRETS = {
  JWT_ACCESS_SECRET: 'production-jwt-secret-0000000000000000000000',
  SECRET_ENCRYPTION_KEY: 'cHJvZHVjdGlvbi1zZWNyZXQtZW5jcnlwdGlvbi1rZXk=',
};

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const config = loadConfig({});
    expect(config.NODE_ENV).toBe('development');
    expect(config.BACKEND_PORT).toBe(8000);
    expect(config.DEFAULT_TIMEZONE).toBe('Asia/Dhaka');
    expect(config.COOKIE_SECURE).toBe(false);
  });

  it('parses booleans and integers', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      ...PRODUCTION_SECRETS,
      BACKEND_PORT: '9000',
      COOKIE_SECURE: 'true',
      REFRESH_TOKEN_TTL_DAYS: '7',
    });
    expect(config.NODE_ENV).toBe('production');
    expect(config.BACKEND_PORT).toBe(9000);
    expect(config.COOKIE_SECURE).toBe(true);
    expect(config.REFRESH_TOKEN_TTL_DAYS).toBe(7);
  });

  it('rejects the development JWT secret in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', ...PRODUCTION_SECRETS, JWT_ACCESS_SECRET: undefined }),
    ).toThrowError(/JWT_ACCESS_SECRET is still the development default/);
  });

  it('rejects the development encryption key in production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        ...PRODUCTION_SECRETS,
        SECRET_ENCRYPTION_KEY: undefined,
      }),
    ).toThrowError(/SECRET_ENCRYPTION_KEY is still the development default/);
  });

  it('allows the development defaults outside production', () => {
    const config = loadConfig({ NODE_ENV: 'development' });
    expect(config.JWT_ACCESS_SECRET).toContain('dev-only-change-me');
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ BACKEND_PORT: 'not-a-port' })).toThrowError(
      /Invalid environment configuration/,
    );
  });
});
