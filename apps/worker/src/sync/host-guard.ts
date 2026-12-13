import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Ports that are considered expected for remote website connections. */
export const WHITELISTED_CONNECTION_PORTS = new Set([21, 22, 990]);

export class PrivateHostBlockedError extends Error {
  readonly code = 'PRIVATE_HOST_BLOCKED';
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = 'PrivateHostBlockedError';
  }
}

export interface HostGuardLogger {
  warn(message: string): void;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local + metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return isPrivateIPv4(mapped[1]);
  if (/^fe[89ab]/.test(normalized)) return true; // link-local fe80::/10
  if (/^f[cd]/.test(normalized)) return true; // unique local fc00::/7
  if (normalized.startsWith('ff')) return true; // multicast
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

/**
 * Resolves a connection host and rejects loopback/private/link-local/metadata
 * targets unless private hosts are explicitly allowed. Ports outside the
 * well-known SFTP/FTP/FTPS set are allowed but logged.
 */
export async function assertHostAllowed(
  hostname: string,
  port: number,
  allowPrivate: boolean,
  logger?: HostGuardLogger,
): Promise<void> {
  if (!WHITELISTED_CONNECTION_PORTS.has(port)) {
    logger?.warn(
      `Connection to ${hostname}:${port} uses a non-standard port; expected 21, 22 or 990`,
    );
  }
  if (allowPrivate) return;

  const host = hostname.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!host) throw new PrivateHostBlockedError('Connection host is empty');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new PrivateHostBlockedError('Connections to localhost are not allowed');
  }

  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new PrivateHostBlockedError(
        `Connection host resolves to a private address (${address}); set ALLOW_PRIVATE_WEBSITE_HOSTS=true to allow it`,
      );
    }
  }
}
