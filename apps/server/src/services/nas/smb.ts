import * as childProcess from 'node:child_process';
import { chmod, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NasConnectionTestResult, NasDirectoryEntry, NasProtocol } from '@lobechat/types';

export const SMB_CLIENT_BIN = process.env.SMB_CLIENT_BIN ?? 'smbclient';
export const SMB_CLIENT_TIMEOUT_MS = 30_000;

const mkdtempAsync = async (prefix: string): Promise<string> => mkdtemp(prefix);

export interface NasSmbSource {
  basePath: string;
  host: string;
  password: string;
  port: number;
  protocol: NasProtocol;
  share: string;
  username: string;
}

export interface SmbClientExecution {
  stderr: string;
  stdout: Buffer;
}

export class SmbClientError extends Error {
  constructor(
    message: string,
    public readonly rawError: string,
  ) {
    super(message);
    this.name = 'SmbClientError';
  }
}

const STATUS_MESSAGES: Record<string, string> = {
  NT_STATUS_ACCESS_DENIED: 'SMB 服务器拒绝了访问，请检查账号权限。',
  NT_STATUS_BAD_NETWORK_NAME: 'SMB 共享不存在或共享名不正确。',
  NT_STATUS_LOGON_FAILURE: 'SMB 登录失败，请检查用户名和密码。',
};

export const extractSmbStatus = (rawError: string): string | undefined =>
  rawError.match(/NT_STATUS_[A-Z0-9_]+/)?.[0];

export const getSmbErrorMessage = (rawError: string): string => {
  const status = extractSmbStatus(rawError);
  return (status && STATUS_MESSAGES[status]) || 'SMB 操作失败，请检查 NAS 地址、共享名和账号权限。';
};

const invalidInput = (message: string): never => {
  throw new SmbClientError(message, message);
};

const hasControlCharacter = (value: string): boolean =>
  [...value].some((character) => (character.codePointAt(0) ?? 0) <= 0x1f);

const validateSource = (source: NasSmbSource): void => {
  if (!/^[A-Za-z0-9._-]+$/.test(source.host)) {
    invalidInput('SMB host must be a hostname or IPv4 address.');
  }

  if (!Number.isInteger(source.port) || source.port < 1 || source.port > 65_535) {
    invalidInput('SMB port must be between 1 and 65535.');
  }

  if (
    !source.share ||
    source.share.includes('\\') ||
    source.share.includes('/') ||
    source.share.includes('"') ||
    hasControlCharacter(source.share)
  ) {
    invalidInput('SMB share contains an invalid character.');
  }

  if (!source.username || hasControlCharacter(source.username)) {
    invalidInput('SMB username contains an invalid character.');
  }

  if (hasControlCharacter(source.password)) {
    invalidInput('SMB password contains an invalid character.');
  }

  normalizeRemotePath(source.basePath);
};

/** Normalize a relative SMB path and reject command or traversal syntax. */
export const normalizeRemotePath = (remotePath: string): string => {
  if (typeof remotePath !== 'string') invalidInput('SMB remote path must be a string.');
  if (hasControlCharacter(remotePath) || /['";]/.test(remotePath)) {
    invalidInput('SMB remote path contains a forbidden character.');
  }
  if (remotePath.startsWith('/') || remotePath.startsWith('\\')) {
    invalidInput('SMB remote path must be relative to the share root.');
  }

  const segments = remotePath.split(/[\\/]+/).filter((segment) => segment && segment !== '.');
  if (segments.some((segment) => segment === '..')) {
    invalidInput('SMB remote path cannot contain a parent directory segment.');
  }

  return segments.join('/');
};

export const buildSmbClientArgs = (
  source: NasSmbSource,
  command: string,
  authFile: string,
): string[] => {
  validateSource(source);
  if (!command || hasControlCharacter(command)) {
    invalidInput('SMB command contains an invalid character.');
  }

  const args = [`//${source.host}/${source.share}`, '-p', String(source.port), '-A', authFile];
  if (source.protocol === 'smb2' || source.protocol === 'smb3') {
    args.push('-m', source.protocol.toUpperCase());
  }
  args.push('-c', command);

  return args;
};

const createAuthFile = async (
  source: NasSmbSource,
): Promise<{ authFile: string; directory: string }> => {
  const directory = await mkdtempAsync(path.join(tmpdir(), 'lobehub-smb-'));
  const authFile = path.join(directory, 'credentials');
  const content = `username = ${source.username}\npassword = ${source.password}\ndomain = \n`;

  try {
    await writeFile(authFile, content, { encoding: 'utf8', mode: 0o600 });
    await chmod(authFile, 0o600);
    return { authFile, directory };
  } catch (error) {
    await rm(directory, { force: true, recursive: true }).catch((cleanupError) => {
      console.error('[smb] failed to remove auth directory after creation error:', cleanupError);
    });
    throw error;
  }
};

const removeAuthFile = async (authFile: string, directory: string): Promise<void> => {
  await unlink(authFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  await rm(directory, { force: true, recursive: true });
};

export const runSmbClient = async (
  source: NasSmbSource,
  command: string,
  options: { maxBytes?: number; spawnImpl?: typeof childProcess.spawn; timeoutMs?: number } = {},
): Promise<SmbClientExecution> => {
  const { authFile, directory } = await createAuthFile(source);
  const spawnImpl = options.spawnImpl ?? childProcess.spawn;

  try {
    return await new Promise<SmbClientExecution>((resolve, reject) => {
      let settled = false;
      let timedOut = false;
      let stdout = Buffer.alloc(0);
      let stderr = Buffer.alloc(0);

      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        callback();
      };

      const child = spawnImpl(SMB_CLIENT_BIN, buildSmbClientArgs(source, command, authFile), {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      child.stdout?.on('data', (chunk: Buffer | string) => {
        const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        stdout = Buffer.concat([stdout, next]);
        if (options.maxBytes !== undefined && stdout.length > options.maxBytes) {
          const rawError = `SMB output exceeded maxBytes (${options.maxBytes}).`;
          finish(() => reject(new SmbClientError(rawError, rawError)));
          child.kill('SIGKILL');
        }
      });
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderr = Buffer.concat([stderr, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      });

      const timeout = setTimeout(() => {
        timedOut = true;
        const rawError = `SMB client timed out after ${options.timeoutMs ?? SMB_CLIENT_TIMEOUT_MS}ms.`;
        finish(() => reject(new SmbClientError('SMB client timed out.', rawError)));
        child.kill('SIGKILL');
      }, options.timeoutMs ?? SMB_CLIENT_TIMEOUT_MS);

      child.once('error', (error) => {
        clearTimeout(timeout);
        const rawError = error.message;
        finish(() => reject(new SmbClientError('Unable to start smbclient.', rawError)));
      });
      child.once('close', (code, signal) => {
        clearTimeout(timeout);
        if (settled) return;
        if (timedOut) {
          finish(() =>
            reject(new SmbClientError('SMB client timed out.', stderr.toString('utf8'))),
          );
          return;
        }

        const rawError = Buffer.concat([stdout, stderr]).toString('utf8').trim();
        if (code !== 0) {
          finish(() =>
            reject(
              new SmbClientError(
                getSmbErrorMessage(rawError),
                rawError || `exit=${code ?? signal}`,
              ),
            ),
          );
          return;
        }

        finish(() => resolve({ stderr: rawError, stdout }));
      });
    });
  } finally {
    await removeAuthFile(authFile, directory);
  }
};

const smbCommandPath = (remotePath: string): string => {
  const normalized = normalizeRemotePath(remotePath);
  return normalized ? `"${normalized}"` : '"."';
};

const parseMtime = (value: string): string => {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value.trim() : new Date(timestamp).toISOString();
};

/** Parse the columnar listing emitted by smbclient 4.x `ls`. */
export const parseSmbclientLs = (output: string, basePath = ''): NasDirectoryEntry[] => {
  const normalizedBasePath = normalizeRemotePath(basePath);
  const entries: NasDirectoryEntry[] = [];

  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*(.*?)\s{2,}([A-Z])\s+(\d+)\s+(.+?)\s*$/u);
    if (!match) continue;

    const [, rawName, type, rawSize, rawMtime] = match;
    const name = rawName.trim();
    if (!name || name === '.' || name === '..') continue;

    const path = [normalizedBasePath, name.replaceAll('\\', '/')].filter(Boolean).join('/');
    entries.push({
      isDir: type === 'D',
      mtime: parseMtime(rawMtime),
      name,
      path,
      size: Number.parseInt(rawSize, 10),
    });
  }

  return entries;
};

const runWithAuth = async (
  source: NasSmbSource,
  command: string,
  options?: Parameters<typeof runSmbClient>[2],
): Promise<SmbClientExecution> => runSmbClient(source, command, options);

export const listDirectory = async (
  source: NasSmbSource,
  remotePath: string,
): Promise<NasDirectoryEntry[]> => {
  const normalized = normalizeRemotePath(remotePath);
  const command = normalized ? `cd ${smbCommandPath(normalized)}; ls` : 'ls';
  const result = await runWithAuth(source, command);
  return parseSmbclientLs(result.stdout.toString('utf8'), normalized);
};

const errorRawText = (error: unknown): string => {
  if (error instanceof SmbClientError) return error.rawError;
  return error instanceof Error ? error.message : String(error);
};

export const testConnection = async (source: NasSmbSource): Promise<NasConnectionTestResult> => {
  const startedAt = Date.now();
  try {
    const entries = await listDirectory(source, source.basePath);
    return {
      basePathExists: true,
      directories: entries.filter((entry) => entry.isDir),
      durationMs: Date.now() - startedAt,
      message: 'SMB 连接成功。',
      ok: true,
    };
  } catch (error) {
    const rawError = errorRawText(error);
    return {
      basePathExists: false,
      durationMs: Date.now() - startedAt,
      message: getSmbErrorMessage(rawError),
      ok: false,
      rawError,
    };
  }
};

const getParentPath = (remotePath: string): { directory: string; name: string } => {
  const normalized = normalizeRemotePath(remotePath);
  const segments = normalized.split('/');
  const name = segments.pop() ?? '';
  return { directory: segments.join('/'), name };
};

const maxBytesError = (maxBytes: number, actualBytes: number): SmbClientError => {
  const rawError = `SMB file exceeds maxBytes: ${actualBytes} > ${maxBytes}.`;
  return new SmbClientError('SMB file exceeds the configured size limit.', rawError);
};

export const downloadFile = async (
  source: NasSmbSource,
  remotePath: string,
  options: { maxBytes: number },
): Promise<Buffer> => {
  if (!Number.isInteger(options.maxBytes) || options.maxBytes < 0) {
    invalidInput('maxBytes must be a non-negative integer.');
  }

  const normalized = normalizeRemotePath(remotePath);
  if (!normalized) invalidInput('SMB remote file path cannot be empty.');

  const { directory, name } = getParentPath(normalized);
  const entries = await listDirectory(source, directory);
  const remoteEntry = entries.find((entry) => entry.path === normalized);
  if (remoteEntry?.isDir) {
    throw new SmbClientError('SMB remote path is a directory.', 'SMB_REMOTE_IS_DIRECTORY');
  }
  if (remoteEntry?.size !== undefined && remoteEntry.size > options.maxBytes) {
    throw maxBytesError(options.maxBytes, remoteEntry.size);
  }

  const result = await runWithAuth(
    source,
    `get "${[directory, name].filter(Boolean).join('/')}" -`,
    {
      maxBytes: options.maxBytes,
    },
  );
  if (result.stdout.length > options.maxBytes) {
    throw maxBytesError(options.maxBytes, result.stdout.length);
  }
  return result.stdout;
};
