import type { CookieOptions } from 'express';
import type { AppConfig } from '@aiwm/shared';

export const REFRESH_COOKIE = 'aiwm_refresh';

export function refreshCookieOptions(config: AppConfig, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    // Never allow an insecure refresh cookie in production, even if misconfigured.
    secure: config.COOKIE_SECURE || config.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: maxAgeMs,
    ...(config.COOKIE_DOMAIN && config.COOKIE_DOMAIN !== 'localhost'
      ? { domain: config.COOKIE_DOMAIN }
      : {}),
  };
}
