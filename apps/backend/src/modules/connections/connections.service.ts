import { Inject, Injectable, Logger } from '@nestjs/common';
import type { WebsiteConnection } from '@aiwm/database';
import {
  createConnector,
  RemoteConnectorError,
  type PermissionReport,
  type RemoteConnector,
  type StorageInfo,
} from '@aiwm/remote-connectors';
import { connectorConfigFromConnection, type ConnectionCredentials } from '@aiwm/site-sync';
import { AppError, ErrorCodes, type AppConfig } from '@aiwm/shared';
import { APP_CONFIG } from '../../config/config.module.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SecretsService } from './secrets.service.js';
import { assertHostAllowed, PrivateHostBlockedError } from './host-guard.js';
import type { CreateConnectionInput, UpdateConnectionInput } from './connections.schemas.js';

export interface PublicConnection {
  id: string;
  label: string | null;
  protocol: string;
  hostname: string;
  port: number;
  username: string;
  remoteRootPath: string;
  connectionStatus: string;
  lastVerifiedAt: Date | null;
  lastError: string | null;
  hostKeyFingerprint: string | null;
  hasSecret: true;
  secretKind: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  protocol: string;
  hostname: string;
  permissions?: PermissionReport;
  storage?: StorageInfo | null;
  hostKeyFingerprint?: string;
  error?: { code: string; message: string };
}

const DEFAULT_PORTS: Record<string, number> = { SFTP: 22, FTPS: 21 };

/**
 * Removes host/user identifiers and credential-looking fragments before an
 * error is persisted or shown to a user.
 */
export function sanitizeConnectionError(
  message: string,
  connection: { hostname: string; username: string },
): string {
  let sanitized = message;
  for (const value of [connection.hostname, connection.username]) {
    if (value) sanitized = sanitized.split(value).join('<redacted>');
  }
  sanitized = sanitized
    .replace(/\b[^/\s:@]+:[^/\s@]+@/g, '<redacted>@')
    .replace(/(password|passphrase|privateKey|secret)\s*[=:]\s*\S+/gi, '$1=<redacted>');
  return sanitized.slice(0, 500);
}

@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(websiteId: string): Promise<PublicConnection[]> {
    const connection = await this.prisma.websiteConnection.findUnique({
      where: { websiteId },
      include: { secret: true },
    });
    return connection ? [this.toPublic(connection)] : [];
  }

  async create(websiteId: string, tenantId: string, input: CreateConnectionInput): Promise<PublicConnection> {
    const existing = await this.prisma.websiteConnection.findUnique({ where: { websiteId } });
    if (existing) {
      throw new AppError(ErrorCodes.CONFLICT, 'This website already has a connection', 409);
    }

    const port = input.port ?? DEFAULT_PORTS[input.protocol]!;
    await this.assertPublicHost(input.hostname, port);

    const kind = `${input.protocol}_CREDENTIALS`;
    const credentials: ConnectionCredentials =
      input.authMethod === 'SSH_KEY'
        ? { privateKey: input.privateKey, ...(input.passphrase ? { passphrase: input.passphrase } : {}) }
        : { password: input.password };

    const secret = await this.secrets.create(tenantId, kind, JSON.stringify(credentials));
    try {
      const connection = await this.prisma.websiteConnection.create({
        data: {
          websiteId,
          label: input.label,
          protocol: input.protocol,
          hostname: input.hostname,
          port,
          username: input.username,
          secretReference: secret.id,
          remoteRootPath: input.remoteRootPath,
        },
        include: { secret: true },
      });
      return this.toPublic(connection);
    } catch (error) {
      await this.secrets.remove(secret.id).catch(() => undefined);
      throw error;
    }
  }

  async update(
    websiteId: string,
    connectionId: string,
    input: UpdateConnectionInput,
  ): Promise<PublicConnection> {
    const connection = await this.getOwned(websiteId, connectionId);

    let credentialsChanged = false;
    if (input.password !== undefined || input.privateKey !== undefined || input.passphrase !== undefined) {
      const current = await this.secrets.read(connection.secretReference);
      const currentCredentials = JSON.parse(current.plaintext) as ConnectionCredentials;
      const next: ConnectionCredentials = {
        ...currentCredentials,
        ...(input.password !== undefined ? { password: input.password } : {}),
        ...(input.privateKey !== undefined ? { privateKey: input.privateKey } : {}),
        ...(input.passphrase !== undefined
          ? input.passphrase === null
            ? {}
            : { passphrase: input.passphrase }
          : {}),
      };
      await this.secrets.replace(connection.secretReference, JSON.stringify(next));
      credentialsChanged = true;
    }

    const nextHostname = input.hostname ?? connection.hostname;
    const nextPort = input.port ?? connection.port;
    // Only a host/port change invalidates the pinned host key. Credential
    // rotation must keep the existing pin.
    const endpointChanged =
      nextHostname !== connection.hostname || nextPort !== connection.port;
    const otherChanged =
      endpointChanged ||
      credentialsChanged ||
      (input.username !== undefined && input.username !== connection.username) ||
      (input.remoteRootPath !== undefined && input.remoteRootPath !== connection.remoteRootPath);

    await this.assertPublicHost(nextHostname, nextPort);

    const updated = await this.prisma.websiteConnection.update({
      where: { id: connection.id },
      data: {
        label: input.label === undefined ? undefined : input.label,
        hostname: input.hostname,
        port: input.port,
        username: input.username,
        remoteRootPath: input.remoteRootPath,
        ...(otherChanged
          ? {
              connectionStatus: 'UNTESTED',
              lastError: null,
              ...(endpointChanged ? { hostKeyFingerprint: null } : {}),
            }
          : {}),
      },
      include: { secret: true },
    });
    return this.toPublic(updated);
  }

  async remove(websiteId: string, connectionId: string): Promise<void> {
    const connection = await this.getOwned(websiteId, connectionId);
    await this.prisma.websiteConnection.delete({ where: { id: connection.id } });
    await this.secrets.remove(connection.secretReference);
  }

  async test(
    websiteId: string,
    connectionId: string,
    options: { write: boolean },
  ): Promise<ConnectionTestResult> {
    const connection = await this.getOwned(websiteId, connectionId);
    await this.assertPublicHost(connection.hostname, connection.port);
    const { plaintext } = await this.secrets.read(connection.secretReference);
    const credentials = JSON.parse(plaintext) as ConnectionCredentials;
    const connectorConfig = connectorConfigFromConnection(connection, credentials);
    const connector: RemoteConnector = createConnector(connectorConfig);

    try {
      await connector.connect();
      const permissions = await connector.testPermissions({ write: options.write });
      const storage = await connector.storageInfo().catch(() => null);
      const fingerprint = connector.getHostKeyFingerprint?.();

      await this.prisma.websiteConnection.update({
        where: { id: connection.id },
        data: {
          connectionStatus: 'OK',
          lastVerifiedAt: new Date(),
          lastError: null,
          ...(fingerprint ? { hostKeyFingerprint: fingerprint } : {}),
        },
      });

      return {
        ok: true,
        protocol: connection.protocol,
        hostname: connection.hostname,
        permissions,
        storage,
        ...(fingerprint ? { hostKeyFingerprint: fingerprint } : {}),
      };
    } catch (error) {
      const mapped =
        error instanceof RemoteConnectorError
          ? { code: error.code, message: error.message }
          : {
              code: (error as { code?: string }).code ?? 'PROTOCOL_ERROR',
              message: error instanceof Error ? error.message : String(error),
            };
      await this.prisma.websiteConnection.update({
        where: { id: connection.id },
        data: {
          connectionStatus: 'FAILED',
          lastError: sanitizeConnectionError(`${mapped.code}: ${mapped.message}`, connection),
        },
      });
      return {
        ok: false,
        protocol: connection.protocol,
        hostname: connection.hostname,
        error: mapped,
      };
    } finally {
      await connector.close().catch(() => undefined);
    }
  }

  private async assertPublicHost(hostname: string, port: number): Promise<void> {
    try {
      await assertHostAllowed(
        hostname,
        port,
        this.config.ALLOW_PRIVATE_WEBSITE_HOSTS,
        this.logger,
      );
    } catch (error) {
      if (error instanceof PrivateHostBlockedError) {
        throw new AppError(ErrorCodes.VALIDATION_FAILED, error.message, 400);
      }
      throw error;
    }
  }

  private async getOwned(
    websiteId: string,
    connectionId: string,
  ): Promise<WebsiteConnection> {
    const connection = await this.prisma.websiteConnection.findFirst({
      where: { id: connectionId, websiteId },
      include: { secret: true },
    });
    if (!connection) throw new AppError(ErrorCodes.CONNECTION_NOT_FOUND, 'Connection not found', 404);
    return connection;
  }

  private toPublic(
    connection: WebsiteConnection & { secret: { kind: string } },
  ): PublicConnection {
    return {
      id: connection.id,
      label: connection.label,
      protocol: connection.protocol,
      hostname: connection.hostname,
      port: connection.port,
      username: connection.username,
      remoteRootPath: connection.remoteRootPath,
      connectionStatus: connection.connectionStatus,
      lastVerifiedAt: connection.lastVerifiedAt,
      lastError: connection.lastError,
      hostKeyFingerprint: connection.hostKeyFingerprint,
      hasSecret: true,
      secretKind: connection.secret.kind,
    };
  }
}
