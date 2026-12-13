import { FtpsConnector } from './ftps-connector.js';
import { SftpConnector } from './sftp-connector.js';
import type { ConnectorFactory, RemoteConnectionConfig, RemoteConnector } from './types.js';

export function createConnector(config: RemoteConnectionConfig): RemoteConnector {
  switch (config.protocol) {
    case 'SFTP':
      return new SftpConnector(config);
    case 'FTPS':
      return new FtpsConnector(config);
    default: {
      const exhaustive: never = config.protocol;
      throw new Error(`Unsupported protocol: ${String(exhaustive)}`);
    }
  }
}

export const defaultConnectorFactory: ConnectorFactory = createConnector;
