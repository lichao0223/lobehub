// @vitest-environment node
import { EventEmitter } from 'node:events';
import { readFile, stat } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NasSmbSource } from './smb';
import {
  buildSmbClientArgs,
  extractSmbStatus,
  listDirectory,
  normalizeRemotePath,
  parseSmbclientLs,
  runSmbClient,
  testConnection,
} from './smb';

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn: spawnMock }));

const source: NasSmbSource = {
  basePath: 'knowledge',
  host: '127.0.0.1',
  password: 'secret password',
  port: 1445,
  protocol: 'auto',
  share: 'office',
  username: 'nasuser',
};

const makeChild = () => {
  const child = new EventEmitter() as EventEmitter & {
    kill: ReturnType<typeof vi.fn>;
    stderr: EventEmitter;
    stdout: EventEmitter;
  };
  child.kill = vi.fn();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  return child;
};

const finishChild = (child: ReturnType<typeof makeChild>, stdout = '', stderr = '', code = 0) => {
  queueMicrotask(() => {
    if (stdout) child.stdout.emit('data', Buffer.from(stdout));
    if (stderr) child.stderr.emit('data', Buffer.from(stderr));
    child.emit('close', code, null);
  });
};

afterEach(() => {
  spawnMock.mockReset();
  vi.useRealTimers();
});

describe('parseSmbclientLs', () => {
  it('parses directories, Chinese names, spaces and filters dot entries', () => {
    const output = [
      '  .                                   D        0  Wed Dec 23 12:06:21 2026',
      '  ..                                  D        0  Wed Dec 23 12:06:32 2026',
      '  报销流程                        D        0  Wed Dec 23 12:06:21 2026',
      '  带 空格 文件.docx              N       22  Wed Dec 23 12:06:21 2026',
      '',
      '307817376 blocks of size 1024. 101220124 blocks available',
    ].join('\n');

    expect(parseSmbclientLs(output, 'knowledge')).toEqual([
      {
        isDir: true,
        mtime: '2026-12-23T12:06:21.000Z',
        name: '报销流程',
        path: 'knowledge/报销流程',
        size: 0,
      },
      {
        isDir: false,
        mtime: '2026-12-23T12:06:21.000Z',
        name: '带 空格 文件.docx',
        path: 'knowledge/带 空格 文件.docx',
        size: 22,
      },
    ]);
  });

  it('returns an empty list for an empty directory', () => {
    expect(
      parseSmbclientLs('  .  D  0  Wed Dec 23 12:06:21 2026\n  .. D 0 Wed Dec 23 12:06:21 2026'),
    ).toEqual([]);
  });
});

describe('argument and credential safety', () => {
  it('adds only the selected dialect and never puts the password in argv', () => {
    expect(buildSmbClientArgs({ ...source, protocol: 'smb3' }, 'ls "."', '/tmp/auth')).toEqual([
      '//127.0.0.1/office',
      '-p',
      '1445',
      '-A',
      '/tmp/auth',
      '-m',
      'SMB3',
      '-c',
      'ls "."',
    ]);
    expect(buildSmbClientArgs(source, 'ls "."', '/tmp/auth')).not.toContain(source.password);
    expect(buildSmbClientArgs(source, 'ls "."', '/tmp/auth')).not.toContain('-m');
  });

  it('writes a 0600 auth file, uses no shell, and removes it after the process exits', async () => {
    const child = makeChild();
    let capturedArgs: string[] | undefined;
    let capturedAuth = '';
    spawnMock.mockImplementation((_bin: string, args: string[], options: { shell: boolean }) => {
      capturedArgs = args;
      expect(options.shell).toBe(false);
      void (async () => {
        const authPath = args[args.indexOf('-A') + 1];
        capturedAuth = await readFile(authPath, 'utf8');
        expect((await stat(authPath)).mode & 0o777).toBe(0o600);
        finishChild(child, '  folder D 0 Wed Dec 23 12:06:21 2026');
      })();
      return child;
    });

    await runSmbClient(source, 'ls "."', { timeoutMs: 1000 });

    expect(capturedArgs).toBeDefined();
    expect(capturedArgs).not.toContain(source.password);
    expect(capturedAuth).toBe('username = nasuser\npassword = secret password\ndomain = \n');
    await expect(stat(capturedArgs![capturedArgs!.indexOf('-A') + 1])).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('kills a process that exceeds the timeout', async () => {
    const child = makeChild();
    spawnMock.mockReturnValue(child);

    await expect(runSmbClient(source, 'ls "."', { timeoutMs: 1 })).rejects.toThrow('timed out');
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });
});

describe('error and path handling', () => {
  it.each([
    ['NT_STATUS_LOGON_FAILURE: bad password', 'NT_STATUS_LOGON_FAILURE'],
    ['NT_STATUS_ACCESS_DENIED', 'NT_STATUS_ACCESS_DENIED'],
    ['NT_STATUS_BAD_NETWORK_NAME', 'NT_STATUS_BAD_NETWORK_NAME'],
  ])('extracts %s', (rawError, status) => {
    expect(extractSmbStatus(rawError)).toBe(status);
  });

  it.each(['../secret', 'a/../secret', 'a;rm', 'a"b', 'a\nb', '/absolute'])(
    'rejects unsafe remote paths: %s',
    (path) => {
      expect(() => normalizeRemotePath(path)).toThrow();
    },
  );

  it('returns a non-throwing failure result with raw NT_STATUS', async () => {
    const child = makeChild();
    spawnMock.mockImplementation(() => {
      finishChild(child, 'session setup failed: NT_STATUS_LOGON_FAILURE\n', '', 1);
      return child;
    });

    await expect(testConnection(source)).resolves.toMatchObject({
      message: 'SMB 登录失败，请检查用户名和密码。',
      ok: false,
      rawError: 'session setup failed: NT_STATUS_LOGON_FAILURE',
    });
  });
});

describe('listDirectory', () => {
  it('passes a relative path and parses the real listing shape', async () => {
    const child = makeChild();
    spawnMock.mockImplementation((_bin: string, args: string[]) => {
      expect(args).toContain('cd "knowledge"; ls');
      finishChild(child, '  报销流程                        D        0  Wed Dec 23 12:06:21 2026');
      return child;
    });

    await expect(listDirectory(source, 'knowledge')).resolves.toEqual([
      {
        isDir: true,
        mtime: '2026-12-23T12:06:21.000Z',
        name: '报销流程',
        path: 'knowledge/报销流程',
        size: 0,
      },
    ]);
  });
});
