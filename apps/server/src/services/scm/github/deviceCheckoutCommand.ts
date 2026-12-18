import type { ResolvedGitProxy } from '@/business/server/adminConsole/networkProxy';

import { withGitProxyEnv } from '../../networkProxy/gitEnv';
import { gitConfigEnv, GITHUB_PAT_GIT_ENV, githubPatGitConfig } from './gitConfig';

/**
 * A github.com HTTPS repository URL, and nothing else: the credential must
 * never be attached to a host nobody checked. Matches what
 * `githubRepositoryOf` accepts in `cloneCredential`, one repository deep.
 */
export const isGitHubRepositoryUrl = (url: string): boolean =>
  /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/.test(url);

/** A relative folder inside the working directory; never an escape or an option. */
const isSafeSourcePath = (path: string | undefined): boolean =>
  !path ||
  (!path.startsWith('/') &&
    !path.includes('\\') &&
    !path.includes(':') &&
    !path.split('/').includes('..'));

/** A branch/tag name git can take after `--branch`, never an option or a refspec. */
const isSafeSourceRef = (ref: string | undefined): boolean =>
  !ref ||
  (!ref.startsWith('-') &&
    !ref.includes('..') &&
    !/[\s~^:?*[\\]/.test(ref) &&
    ![...ref].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127));

/**
 * The one command that checks a run's GitHub sources out on the device with
 * the caller's token.
 *
 * Same contract as `buildTfsDeviceCheckout`, and for the same reasons:
 *
 * - The token rides in `GITHUB_TOKEN` in this command's environment only. The
 *   git credential helper is the one `githubPatGitConfig` already defines — it
 *   reads the variable when git asks, so the token never enters the command
 *   string, the checkout's `.git/config`, or any `~/.gitconfig`
 *   (`GIT_CONFIG_GLOBAL` points at the null device for every git child).
 * - An existing checkout of the same origin is kept; a folder holding anything
 *   else is left untouched and reported, never deleted.
 * - Symlinks are refused while walking to the target, and the resolved target
 *   must stay under the working directory.
 * - Hooks, prompts, tracing and system/global configuration are disabled.
 */
export const buildGitHubDeviceCheckout = (input: {
  proxy?: ResolvedGitProxy | null;
  sources: { path?: string; ref?: string; url: string }[];
  token: string;
}) => {
  for (const source of input.sources) {
    if (
      !isGitHubRepositoryUrl(source.url) ||
      !isSafeSourcePath(source.path) ||
      !isSafeSourceRef(source.ref)
    )
      throw new Error('Invalid GitHub checkout source');
  }

  // The proxy is appended to the credential pairs, not written beside them:
  // the script below rebuilds its environment from `process.env` and git reads
  // one `GIT_CONFIG_COUNT`, so a second, separately numbered set would be
  // silently ignored. `withGitProxyEnv` renumbers, which is why nothing here
  // counts keys by hand.
  const env = withGitProxyEnv(
    {
      ...GITHUB_PAT_GIT_ENV,
      ...gitConfigEnv(githubPatGitConfig()),
      GITHUB_TOKEN: input.token,
    },
    input.proxy,
  );

  // No personal credential appears in the command, result, or repository config.
  const script = `
(async () => {
  const { execFile } = require('node:child_process');
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const os = require('node:os');
  const exec = require('node:util').promisify(execFile);
  const env = Object.assign({}, process.env, { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' });
  for (const key of Object.keys(env)) if (key.indexOf('GIT_TRACE') === 0 || key === 'GIT_CURL_VERBOSE') delete env[key];
  const git = async (args) => (await exec('git', ['-c', 'core.hooksPath=' + os.devNull].concat(args), { env: env, timeout: 600000, maxBuffer: 1024 * 1024 })).stdout.trim();
  const normalize = (url) => String(url).trim().replace(/\\/+$/, '').replace(/\\.git$/, '');
  const sources = ${JSON.stringify(input.sources)};
  for (const source of sources) {
    const root = await fs.realpath(process.cwd());
    const target = path.resolve(source.path || '.');
    let parent = root;
    for (const part of (source.path || '.').split('/').filter(part => part && part !== '.')) {
      parent = path.join(parent, part);
      await fs.mkdir(parent, { recursive: true });
      if ((await fs.lstat(parent)).isSymbolicLink()) throw new Error('GitHub checkout cannot use a symbolic link');
    }
    const actual = await fs.realpath(target);
    const relative = path.relative(root, actual);
    if (relative === '..' || relative.indexOf('..' + path.sep) === 0 || path.isAbsolute(relative)) throw new Error('GitHub checkout escapes the working folder');
    const entries = await fs.readdir(target);
    if (entries.length) {
      if (entries.indexOf('.git') !== -1 && normalize(await git(['-C', target, 'remote', 'get-url', 'origin'])) === normalize(source.url)) continue;
      throw new Error('GitHub checkout requires an empty working folder; existing files were preserved');
    }
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'lobe-github-'));
    try {
      const checkout = path.join(staging, 'repo');
      const branch = source.ref ? ['--branch', source.ref] : [];
      await git(['clone', '--depth', '1'].concat(branch, ['--', source.url, checkout]));
      await fs.cp(checkout, target, { recursive: true, force: false });
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
  }
  console.log('GitHub repository checkout ready.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });`;

  return {
    command: `node -e "eval(Buffer.from('${Buffer.from(script).toString('base64')}','base64').toString())"`,
    env,
  };
};
