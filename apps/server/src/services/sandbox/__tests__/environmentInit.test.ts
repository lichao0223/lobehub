import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ResolvedGitProxy } from '@/business/server/adminConsole/networkProxy';

import {
  buildSandboxEnvironmentInitCommand,
  environmentInitRan,
  environmentInitReport,
  hasEnvironmentInitWork,
  type SandboxInitialization,
  toSandboxInitialization,
  withEnvironmentVariables,
} from '../environmentInit';

const sandbox = { home: '', tmp: '' };

const run = (command: string, cwd: string) => {
  const env = { ...process.env, HOME: sandbox.home, TMPDIR: sandbox.tmp };
  try {
    return {
      status: 0,
      stdout: execFileSync('bash', ['-c', command], { cwd, encoding: 'utf8', env }),
    };
  } catch (error) {
    const failure = error as { status: number; stdout: string };
    return { status: failure.status, stdout: failure.stdout };
  }
};

describe('toSandboxInitialization', () => {
  it('keeps git sources, setup and variables', () => {
    expect(
      toSandboxInitialization({
        configuration: {
          bootstrapCommand: '  pnpm install  ',
          env: { REGION: 'us' },
          sources: [
            { kind: 'git', ref: 'main', url: 'https://github.com/a/b.git' },
            { kind: 'files', uri: 's3://legacy' },
          ],
        },
        id: 'env_1',
        name: 'Tools',
      }),
    ).toEqual({
      bootstrapCommand: 'pnpm install',
      env: { REGION: 'us' },
      environmentId: 'env_1',
      name: 'Tools',
      sources: [{ ref: 'main', url: 'https://github.com/a/b.git' }],
    });
  });

  it('lays several repositories out side by side, never one inside another', () => {
    expect(
      toSandboxInitialization({
        configuration: {
          sources: [
            { kind: 'git', url: 'https://github.com/lobehub/lobehub' },
            { kind: 'git', path: 'lobe-ui', url: 'https://github.com/lobehub/lobe-ui' },
          ],
        },
        id: 'env-1',
        name: 'Two',
      })?.sources,
    ).toEqual([
      { path: 'lobehub', url: 'https://github.com/lobehub/lobehub' },
      { path: 'lobe-ui', url: 'https://github.com/lobehub/lobe-ui' },
    ]);
  });

  it('asks for nothing when the environment has neither a repository nor setup', () => {
    expect(
      toSandboxInitialization({
        configuration: { sources: [{ kind: 'files', uri: 's3://x' }] },
        id: 'env_1',
        name: 'Empty',
      }),
    ).toBeUndefined();
  });

  it('keeps an environment that only declares variables, with nothing to apply to the folder', () => {
    const init = toSandboxInitialization({
      configuration: { env: { LOBEHUB_ADMIN_URL: 'https://admin.example.com' } },
      id: 'env_1',
      name: 'lobe-admin',
    });

    expect(init).toEqual({
      env: { LOBEHUB_ADMIN_URL: 'https://admin.example.com' },
      environmentId: 'env_1',
      name: 'lobe-admin',
      sources: [],
    });
    expect(hasEnvironmentInitWork(init!)).toBe(false);
  });
});

describe('withEnvironmentVariables', () => {
  let work: string;

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'lobe-env-vars-'));
    sandbox.home = work;
    sandbox.tmp = work;
  });

  afterEach(() => {
    rmSync(work, { force: true, recursive: true });
  });

  it('exports the variables into the command and whatever it starts', () => {
    const command = withEnvironmentVariables(
      'bash -c "printenv LOBEHUB_ADMIN_URL"; echo "$REGION"',
      {
        LOBEHUB_ADMIN_URL: 'https://admin.example.com',
        REGION: 'us',
      },
    );

    expect(run(command, work).stdout).toBe('https://admin.example.com\nus\n');
  });

  it('keeps values literal, quotes and substitutions included', () => {
    const value = `it's $(echo pwned) \`id\` $HOME`;

    expect(
      run(withEnvironmentVariables('printf %s "$TRICKY"', { TRICKY: value }), work).stdout,
    ).toBe(value);
  });

  it('lets the command override a variable for itself', () => {
    expect(
      run(withEnvironmentVariables('REGION=eu; echo "$REGION"', { REGION: 'us' }), work).stdout,
    ).toBe('eu\n');
  });

  it('skips names a shell cannot export and leaves the command alone without variables', () => {
    expect(withEnvironmentVariables('ls', { 'BAD-NAME': 'x' })).toBe('ls');
    expect(withEnvironmentVariables('ls', undefined)).toBe('ls');
  });

  // CUST-026: the push is a fresh shell an hour later, so the proxy has to be
  // re-exported in front of it — and it has to be exported even when the
  // environment declares no variables of its own.
  it('puts the proxy in front of a command even with no variables to export', () => {
    const proxy: ResolvedGitProxy = {
      noProxy: 'localhost,127.0.0.1',
      proxyUrl: 'socks5h://user:pass@proxy.example.com:1080',
    };

    const command = withEnvironmentVariables('git config --get-regexp proxy', undefined, proxy);

    // Every pair the producer emits: the URL, the auth method that stops git
    // falling back to a 401 challenge, and the bypass list — the three keys the
    // operating contract names, host-scoped to github.com.
    expect(run(command, work).stdout).toBe(
      [
        'http.https://github.com.proxy socks5h://user:pass@proxy.example.com:1080',
        'http.https://github.com.proxyauthmethod basic',
        'http.https://github.com.noproxy localhost,127.0.0.1',
      ].join('\n') + '\n',
    );
  });

  it('leaves a command byte-identical when there is no proxy and no variable', () => {
    expect(withEnvironmentVariables('ls', undefined, undefined)).toBe('ls');
    expect(withEnvironmentVariables('ls', {}, null as never)).toBe('ls');
  });
});

describe('buildSandboxEnvironmentInitCommand', () => {
  let root: string;
  let repo: string;
  let work: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'lobe-env-init-'));
    repo = path.join(root, 'repo');
    work = path.join(root, 'work');
    mkdirSync(repo);
    mkdirSync(work);
    sandbox.home = path.join(root, 'home');
    sandbox.tmp = path.join(root, 'tmp');
    mkdirSync(sandbox.home);
    mkdirSync(sandbox.tmp);
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_AUTHOR_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
        },
      });
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'README.md'), 'hello');
    git('add', '.');
    git('commit', '-qm', 'init');
  });

  afterEach(() => rmSync(root, { force: true, recursive: true }));

  const init = (overrides: Partial<SandboxInitialization> = {}): SandboxInitialization => ({
    bootstrapCommand: 'echo "$REGION" > setup.txt',
    env: { REGION: 'eu' },
    environmentId: 'env_1',
    name: "Bob's tools",
    sources: [{ url: `file://${repo}` }],
    ...overrides,
  });

  it('clones the repository with its history and runs setup with the variables, leaving nothing of its own', () => {
    const result = run(buildSandboxEnvironmentInitCommand(init()), work);

    expect(result.status).toBe(0);
    expect(environmentInitRan(result.stdout)).toBe(true);
    expect(environmentInitReport(result.stdout)).toBe(
      `Initialized from the environment Bob's tools.`,
    );
    expect(readFileSync(path.join(work, 'README.md'), 'utf8')).toBe('hello');
    expect(existsSync(path.join(work, '.git'))).toBe(true);
    expect(readFileSync(path.join(work, 'setup.txt'), 'utf8').trim()).toBe('eu');
    // Only what the repository and setup put there: no marker beside them.
    expect(readdirSync(work).sort()).toEqual(['.git', 'README.md', 'setup.txt']);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: work, encoding: 'utf8' })).toBe(
      '?? setup.txt\n',
    );
  });

  it('does nothing and prints nothing once the folder holds the checkout', () => {
    const command = buildSandboxEnvironmentInitCommand(init());
    run(command, work);
    rmSync(path.join(work, 'setup.txt'));

    const again = run(command, work);

    expect(again).toEqual({ status: 0, stdout: '' });
    expect(existsSync(path.join(work, 'setup.txt'))).toBe(false);
  });

  it('retries a failed TFS checkout on the next turn after authorization or connectivity is repaired', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({
        cloneCredential: {
          tfs: { authType: 'ntlm', username: 'DOMAIN\\user', secret: 'test-only' },
          urlPrefix: 'https://tfs.example.com/Collection/',
        },
      }),
    );
    run(
      buildSandboxEnvironmentInitCommand(init({ sources: [{ url: `file://${root}/missing` }] })),
      work,
    );
    const retry = run(command, work);
    expect(environmentInitReport(retry.stdout)).toContain('Initialized from the environment');
    expect(readFileSync(path.join(work, 'README.md'), 'utf8')).toBe('hello');
  });

  // A project checkout removed while its sandbox lived on is made again empty;
  // the record of the first clone used to keep it empty for good.
  it('clones again into a checkout folder that was emptied after it was initialized', () => {
    const command = buildSandboxEnvironmentInitCommand(init());
    run(command, work);
    rmSync(work, { force: true, recursive: true });
    mkdirSync(work);

    const again = run(command, work);

    expect(environmentInitRan(again.stdout)).toBe(true);
    expect(readFileSync(path.join(work, 'README.md'), 'utf8')).toBe('hello');
  });

  it('does not retry a failed clone just because its folder is still empty', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({ bootstrapCommand: undefined, sources: [{ url: `file://${root}/missing` }] }),
    );

    expect(environmentInitReport(run(command, work).stdout)).toContain('failed');
    expect(run(command, work).stdout).toBe('');
  });

  it('leaves a folder that already holds files alone, silently', () => {
    writeFileSync(path.join(work, 'mine.txt'), 'work');

    const result = run(buildSandboxEnvironmentInitCommand(init()), work);

    expect(result).toEqual({ status: 0, stdout: '' });
    expect(existsSync(path.join(work, 'README.md'))).toBe(false);
  });

  it('checks out side-by-side repositories even when the working folder holds other files', () => {
    writeFileSync(path.join(work, 'mine.txt'), 'work');

    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({
          bootstrapCommand: undefined,
          sources: [
            { path: 'one', url: `file://${repo}` },
            { path: 'two', url: `file://${repo}` },
          ],
        }),
      ),
      work,
    );

    expect(environmentInitRan(result.stdout)).toBe(true);
    expect(readFileSync(path.join(work, 'one', 'README.md'), 'utf8')).toBe('hello');
    expect(readFileSync(path.join(work, 'two', 'README.md'), 'utf8')).toBe('hello');
    expect(readFileSync(path.join(work, 'mine.txt'), 'utf8')).toBe('work');
  });

  it('fills in a missing side-by-side checkout without touching the one already there', () => {
    mkdirSync(path.join(work, 'two'));
    writeFileSync(path.join(work, 'two', 'mine.txt'), 'work');

    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({
          bootstrapCommand: undefined,
          sources: [
            { path: 'one', url: `file://${repo}` },
            { path: 'two', url: `file://${repo}` },
          ],
        }),
      ),
      work,
    );

    expect(environmentInitRan(result.stdout)).toBe(true);
    expect(readFileSync(path.join(work, 'one', 'README.md'), 'utf8')).toBe('hello');
    expect(readFileSync(path.join(work, 'two', 'mine.txt'), 'utf8')).toBe('work');
    expect(existsSync(path.join(work, 'two', 'README.md'))).toBe(false);
  });

  it('runs a setup that writes nothing into the folder once, not on every call', () => {
    // A global install leaves the folder empty, and each tool call starts a
    // fresh service: the record in the sandbox is what stops a rerun.
    const command = buildSandboxEnvironmentInitCommand(
      init({ bootstrapCommand: 'echo ran >> "$HOME/setup-runs"', sources: [] }),
    );

    expect(environmentInitRan(run(command, work).stdout)).toBe(true);
    expect(run(command, work).stdout).toBe('');
    expect(readFileSync(path.join(sandbox.home, 'setup-runs'), 'utf8')).toBe('ran\n');
    expect(readdirSync(work)).toEqual([]);
  });

  it('reports a failed setup once rather than retrying it on every call', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({ bootstrapCommand: 'exit 7', sources: [] }),
    );

    expect(environmentInitReport(run(command, work).stdout)).toContain('failed (exit 7)');
    expect(run(command, work).stdout).toBe('');
  });

  it('initializes another empty folder with the same environment on its own', () => {
    const command = buildSandboxEnvironmentInitCommand(init());
    const other = path.join(root, 'other');
    mkdirSync(other);

    run(command, work);

    expect(environmentInitRan(run(command, other).stdout)).toBe(true);
    expect(existsSync(path.join(other, 'README.md'))).toBe(true);
  });

  it('leaves no staging copy of the repository behind, whether setup succeeds or fails', () => {
    run(buildSandboxEnvironmentInitCommand(init()), work);
    const failing = path.join(root, 'failing');
    mkdirSync(failing);
    run(buildSandboxEnvironmentInitCommand(init({ bootstrapCommand: 'exit 3' })), failing);

    // Apple Git may create its own xcrun cache beside our staging directory.
    expect(readdirSync(sandbox.tmp).filter((name) => !name.startsWith('xcrun_'))).toEqual([]);
  });

  it('gives git the clone credential for the clones alone, and keeps it out of the checkout', () => {
    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({
          bootstrapCommand: 'echo "[$GIT_CONFIG_VALUE_0]" > seen.txt',
          cloneCredential: {
            header: 'Authorization: Basic c2VjcmV0',
            urlPrefix: 'https://github.com/',
          },
        }),
      ),
      work,
    );

    expect(environmentInitReport(result.stdout)).toContain('Initialized');
    // Setup, which runs after the clones, cannot read it back.
    expect(readFileSync(path.join(work, 'seen.txt'), 'utf8').trim()).toBe('[]');
    expect(readFileSync(path.join(work, '.git', 'config'), 'utf8')).not.toContain('c2VjcmV0');
    expect(result.stdout).not.toContain('c2VjcmV0');
  });

  it('gives git one credential per repository when there are several, and unsets them all', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({
        bootstrapCommand: 'echo "[$GIT_CONFIG_COUNT$GIT_CONFIG_VALUE_1]" > seen.txt',
        cloneCredentials: [
          { header: 'Authorization: Basic b25l', urlPrefix: 'https://github.com/acme/one' },
          { header: 'Authorization: Basic dHdv', urlPrefix: 'https://github.com/acme/two' },
        ],
      }),
    );

    expect(command).toContain('GIT_CONFIG_COUNT=2');
    expect(command).toContain('http.https://github.com/acme/two.extraHeader');
    const result = run(command, work);
    expect(environmentInitReport(result.stdout)).toContain('Initialized');
    expect(readFileSync(path.join(work, 'seen.txt'), 'utf8').trim()).toBe('[]');
  });

  it('keeps the variables out of the shell that runs afterwards', () => {
    run(buildSandboxEnvironmentInitCommand(init()), work);

    expect(
      run(`${buildSandboxEnvironmentInitCommand(init())}; echo "[$REGION]"`, work).stdout,
    ).toBe('[]\n');
  });

  it('removes personal TFS credential helpers before setup and keeps them out of the checkout', () => {
    const secret = "test secret with ' and $()";
    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({
          bootstrapCommand: 'env | grep ^GIT_CONFIG_ > seen.txt || true',
          cloneCredential: {
            tfs: { authType: 'ntlm', username: 'DOMAIN\\user', secret },
            urlPrefix: 'https://tfs.example.com/Collection/',
          },
        }),
      ),
      work,
    );
    expect(environmentInitReport(result.stdout)).toContain('Initialized');
    expect(readFileSync(path.join(work, 'seen.txt'), 'utf8')).toBe('');
    expect(readFileSync(path.join(work, '.git', 'config'), 'utf8')).not.toContain(secret);
    expect(result.stdout).not.toContain(secret);
  });

  it('does not clone or run setup after an authorization refusal and can retry after reconnecting', () => {
    const blocked = run(
      buildSandboxEnvironmentInitCommand(init({ authorizationError: 'unavailable' })),
      work,
    );
    expect(blocked.stdout).toContain('Connect your personal TFS account');
    expect(readdirSync(work)).toEqual([]);
    const retry = run(buildSandboxEnvironmentInitCommand(init()), work);
    expect(environmentInitReport(retry.stdout)).toContain('Initialized');
    expect(existsSync(path.join(work, 'README.md'))).toBe(true);
  });

  it('refuses a source path that leaves the working directory', () => {
    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({ sources: [{ path: '../out', url: `file://${repo}` }] }),
      ),
      work,
    );

    expect(result.stdout).toContain('unusable path');
    expect(existsSync(path.join(root, 'out'))).toBe(false);
  });
});

/**
 * CUST-026. The proxy has to survive the whole script, not just the clone: a
 * TFS credential is unset the moment the clone is done, and the proxy shares
 * the same `GIT_CONFIG_*` namespace, so a teardown that clears the slots would
 * take the proxy with it and the push hours later would go direct.
 */
describe('buildSandboxEnvironmentInitCommand with a git proxy', () => {
  let root: string;
  let repo: string;
  let work: string;

  const proxy: ResolvedGitProxy = {
    noProxy: 'localhost,127.0.0.1',
    proxyUrl: 'socks5h://socksuser:tellhow@23.149.36.133:1080',
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'lobe-env-proxy-'));
    repo = path.join(root, 'repo');
    work = path.join(root, 'work');
    mkdirSync(repo);
    mkdirSync(work);
    sandbox.home = path.join(root, 'home');
    sandbox.tmp = path.join(root, 'tmp');
    mkdirSync(sandbox.home);
    mkdirSync(sandbox.tmp);
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_AUTHOR_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
        },
      });
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'README.md'), 'hello');
    git('add', '.');
    git('commit', '-qm', 'init');
  });

  afterEach(() => rmSync(root, { force: true, recursive: true }));

  const init = (overrides: Partial<SandboxInitialization> = {}): SandboxInitialization => ({
    environmentId: 'env_1',
    name: 'Tools',
    proxy,
    sources: [{ url: `file://${repo}` }],
    ...overrides,
  });

  // The initializer's exports live in its own subshell, so "still set" is not
  // the invariant — setup runs inside that subshell, after the credential
  // teardown, and that is the last thing git does before the conversation's
  // own commands (which get the proxy from `withEnvironmentVariables`).
  // Reading the pairs git itself reads is the only way to tell "the variable is
  // still set" from "git still honours it": a count that disagrees with the
  // keys leaves them in the environment and invisible to git.
  it('leaves setup reading the proxy, where the later push reads it', () => {
    const result = run(
      buildSandboxEnvironmentInitCommand(
        init({
          bootstrapCommand:
            'git config --get http.https://github.com.proxy > proxy.txt; echo "$no_proxy" > noproxy.txt',
        }),
      ),
      work,
    );

    expect(environmentInitRan(result.stdout)).toBe(true);
    expect(readFileSync(path.join(work, 'proxy.txt'), 'utf8').trim()).toBe(proxy.proxyUrl);
    expect(readFileSync(path.join(work, 'noproxy.txt'), 'utf8').trim()).toBe(proxy.noProxy);
    // Nothing written into the checkout's own config.
    expect(readFileSync(path.join(work, '.git', 'config'), 'utf8')).not.toContain(proxy.proxyUrl);
  });

  it('scopes the proxy to github.com and never sets a global one', () => {
    const command = buildSandboxEnvironmentInitCommand(init());

    expect(command).toContain('http.https://github.com.proxy');
    expect(command).not.toContain(`'http.proxy'`);
    expect(command).not.toContain(`export GIT_CONFIG_VALUE_1=''`);
  });

  it('numbers the proxy above nothing, and the TFS credential above the proxy', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({
        cloneCredential: {
          tfs: { authType: 'ntlm', username: 'DOMAIN\\user', secret: 'test-only' },
          urlPrefix: 'https://tfs.example.com/Collection/',
        },
      }),
    );

    // Three proxy pairs (proxy, proxyAuthMethod, noProxy), so the credential
    // starts at 3 — this is the number that would silently misalign if the
    // producer ever emitted a different count than it reported.
    expect(command).toContain(`export GIT_CONFIG_KEY_0='http.https://github.com.proxy'`);
    expect(command).toContain(`export GIT_CONFIG_KEY_1='http.https://github.com.proxyAuthMethod'`);
    expect(command).toContain(`export GIT_CONFIG_KEY_2='http.https://github.com.noProxy'`);
    expect(command).toContain(`export GIT_CONFIG_COUNT=3`);
    expect(command).toContain(`export GIT_CONFIG_KEY_3='credential.helper'`);
    expect(command).toContain(`export GIT_CONFIG_COUNT=6`);
  });

  it('drops the TFS credential but restores the proxy once the clone is done', () => {
    const tfsInit = init({
      bootstrapCommand:
        'echo "count=$GIT_CONFIG_COUNT" > seen.txt; git config --get http.https://github.com.proxy >> seen.txt; git config --get credential.helper >> seen.txt 2>/dev/null || echo no-credential >> seen.txt',
      cloneCredential: {
        tfs: { authType: 'ntlm', username: 'DOMAIN\\user', secret: 'test-only' },
        urlPrefix: 'https://tfs.example.com/Collection/',
      },
    });

    const result = run(buildSandboxEnvironmentInitCommand(tfsInit), work);

    expect(environmentInitRan(result.stdout)).toBe(true);
    // The credential slots are released; what git still reads is the proxy.
    expect(readFileSync(path.join(work, 'seen.txt'), 'utf8').trim().split('\n')).toEqual([
      'count=3',
      proxy.proxyUrl,
      'no-credential',
    ]);
  });

  it('adds nothing at all when the deployment has no proxy', () => {
    const command = buildSandboxEnvironmentInitCommand(init({ proxy: undefined }));

    expect(command).not.toContain('GIT_CONFIG_KEY');
    expect(command).not.toContain('no_proxy');
  });

  it('continues the numbering past a count the environment declared itself', () => {
    const command = buildSandboxEnvironmentInitCommand(
      init({
        env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.pager', GIT_CONFIG_VALUE_0: 'cat' },
      }),
    );

    // The environment's own pair keeps slot 0; the proxy block starts at 1 and
    // runs to 3 inclusive, so the count is 4 — one past its last populated slot.
    expect(command).toContain(`export GIT_CONFIG_KEY_0='core.pager'`);
    expect(command).toContain(`export GIT_CONFIG_KEY_1='http.https://github.com.proxy'`);
    expect(command).toContain(`export GIT_CONFIG_COUNT=4`);
  });
});
