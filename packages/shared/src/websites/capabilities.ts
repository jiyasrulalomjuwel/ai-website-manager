import type { WebsiteType } from '../enums';

export interface WebsiteCapabilities {
  supportsSourceSync: boolean;
  supportsWordPressApi: boolean;
  supportsProductLibrary: boolean;
  supportsUiAudit: boolean;
}

/**
 * Capability flags are derived from the website type, never stored, so changing
 * this map is a code change covered by tests.
 */
export const WEBSITE_CAPABILITIES: Record<WebsiteType, WebsiteCapabilities> = {
  GENERAL: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: false,
    supportsUiAudit: true,
  },
  WORDPRESS: {
    supportsSourceSync: true,
    supportsWordPressApi: true,
    supportsProductLibrary: false,
    supportsUiAudit: true,
  },
  BLOG_NEWS: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: false,
    supportsUiAudit: true,
  },
  ECOMMERCE: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: true,
    supportsUiAudit: true,
  },
  PRODUCT_PRICE_LIBRARY: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: true,
    supportsUiAudit: true,
  },
  STATIC: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: false,
    supportsUiAudit: true,
  },
  CUSTOM: {
    supportsSourceSync: true,
    supportsWordPressApi: false,
    supportsProductLibrary: false,
    supportsUiAudit: true,
  },
};

export function capabilitiesFor(type: WebsiteType): WebsiteCapabilities {
  return WEBSITE_CAPABILITIES[type];
}

/**
 * Normalizes user input into a bare hostname: strips protocol, path, port and
 * trailing dot, lowercases and converts IDNs to punycode.
 * Throws on input that does not contain a usable hostname.
 */
export function normalizeDomain(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Domain is required');
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    throw new Error('Invalid domain');
  }
  const hostname = url.hostname.replace(/\.$/, '').toLowerCase();
  if (!hostname) throw new Error('Domain is required');
  return hostname;
}
