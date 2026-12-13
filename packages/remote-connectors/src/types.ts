export type RemoteProtocol = 'SFTP' | 'FTPS';

export interface RemoteEntry {
  /** Path relative to the connection root, POSIX separators. */
  path: string;
  type: 'file' | 'dir' | 'symlink';
  size: number;
  mtime: Date;
  mode: number;
}

export interface RemoteConnectionConfig {
  protocol: RemoteProtocol;
  host: string;
  port: number;
  username: string;
  remoteRootPath: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  /** SHA256 host-key fingerprint (TOFU). Only used by SFTP. */
  expectedHostKeyFingerprint?: string;
}

export interface PermissionReport {
  rootExists: boolean;
  canRead: boolean;
  canWrite: boolean | null;
  listingSample: number;
}

export interface StorageInfo {
  totalBytes?: number;
  freeBytes?: number;
  usedBytes?: number;
}

export interface RemoteConnector {
  connect(): Promise<void>;
  testPermissions(options?: { write?: boolean }): Promise<PermissionReport>;
  storageInfo(): Promise<StorageInfo | null>;
  list(root: string): AsyncIterable<RemoteEntry>;
  download(remotePath: string, localPath: string): Promise<void>;
  upload(localPath: string, remotePath: string): Promise<void>;
  mkdir(remotePath: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  close(): Promise<void>;
  /** Set after connecting to an SFTP server without a pinned fingerprint. */
  getHostKeyFingerprint?(): string | undefined;
}

export type ConnectorFactory = (config: RemoteConnectionConfig) => RemoteConnector;
