import type { WebsiteConnection } from '@aiwm/database';
import type { RemoteConnectionConfig } from '@aiwm/remote-connectors';

export interface ConnectionCredentials {
  password?: string;
  privateKey?: string;
  passphrase?: string;
}

/** Builds a connector config from a stored connection and decrypted credentials. */
export function connectorConfigFromConnection(
  connection: Pick<
    WebsiteConnection,
    'protocol' | 'hostname' | 'port' | 'username' | 'remoteRootPath' | 'hostKeyFingerprint'
  >,
  credentials: ConnectionCredentials,
): RemoteConnectionConfig {
  return {
    protocol: connection.protocol,
    host: connection.hostname,
    port: connection.port,
    username: connection.username,
    remoteRootPath: connection.remoteRootPath,
    password: credentials.password,
    privateKey: credentials.privateKey,
    passphrase: credentials.passphrase,
    expectedHostKeyFingerprint: connection.hostKeyFingerprint ?? undefined,
  };
}
