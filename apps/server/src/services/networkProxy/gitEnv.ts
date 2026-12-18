import type { ResolvedGitProxy } from '@/business/server/adminConsole/networkProxy';

import { withGitConfigEntries } from '../scm/github/gitConfig';

/**
 * The one place a proxy turns into git configuration (CUST-026).
 *
 * Every git execution point that talks to github.com calls one of the three
 * producers below instead of assembling `GIT_CONFIG_*` itself, so the list of
 * keys, their numbering and the bypass variable cannot drift between the
 * device commands, the sandbox scripts and the agent's own shell.
 *
 * **Host-scoped, never global.** `http.https://github.com.proxy` applies to
 * github.com and nothing else, which is what keeps a TFS clone on the internal
 * collection out of a public proxy. A global `http.proxy` would send it there
 * and TFS would fail immediately — measured, not assumed:
 *
 * ```text
 * http.proxy (global)          -> gitlab.com  fatal: Failed to connect to 127.0.0.1 port 9
 * http.https://example.com.proxy -> github.com  OK   (a non-matching host is untouched)
 * ```
 *
 * **Environment, never `-c`.** `git -c http.proxy=<url>` puts the password in
 * `/proc/PID/cmdline`, which every user on the machine can read; a
 * `GIT_CONFIG_VALUE_n` entry is readable only by the same uid. The count must
 * be exact in both directions: one too small silently ignores the trailing
 * keys, one too large aborts the command with `missing config key`.
 *
 * **`no_proxy` has to be set, not left alone.** An explicit host-scoped proxy
 * key is still suppressed by an ambient `no_proxy=github.com` on the device.
 * Writing the configured value over it is what makes the injection reliable on
 * a machine that already carries a corporate bypass list.
 */

/** The only host this deployment proxies. Matches `GITHUB_PROXY_HOST`. */
export const PROXY_GIT_HOST = 'github.com';

/**
 * The `git config` pairs that route github.com through the proxy.
 *
 * `proxyAuthMethod` is added only when the URL carries a username: git infers
 * basic auth from `user:pass@` in most cases, but naming it removes the
 * fallback to a 401 dance on a proxy that answers with an unusual challenge.
 *
 * The `noProxy` pair is declared here as well, so the bypass travels with the
 * proxy rather than living only in the environment. Measured on the git this
 * deployment ships (2.34.1): **the pair is accepted but ignored** — a dead
 * proxy plus `http.https://github.com.noProxy=github.com` still fails, while
 * the same bypass in `no_proxy` succeeds. It is emitted anyway because the
 * operating contract names it and a later git may honour it; the pair that
 * actually takes effect is the environment variable from
 * {@link proxyNoProxyEnv}, which every producer below writes unconditionally.
 * The value is the configured bypass list, never `github.com` itself.
 */
export const proxyGitConfig = (proxy: ResolvedGitProxy): [string, string][] => {
  const urlPrefix = `https://${PROXY_GIT_HOST}`;
  const entries: [string, string][] = [[`http.${urlPrefix}.proxy`, proxy.proxyUrl]];

  const hasCredential = (() => {
    try {
      return new URL(proxy.proxyUrl).username !== '';
    } catch {
      // A URL this module cannot parse was already rejected by
      // `resolveGitProxy`; treat it as credential-less rather than throw here.
      return false;
    }
  })();
  if (hasCredential) entries.push([`http.${urlPrefix}.proxyAuthMethod`, 'basic']);

  entries.push([`http.${urlPrefix}.noProxy`, proxy.noProxy]);

  return entries;
};

/**
 * The bypass list, in both spellings.
 *
 * libcurl (and therefore git) reads `no_proxy`, some tools read `NO_PROXY`, and
 * a device image may carry either. Setting both to the configured value is what
 * overrides a stale ambient entry instead of inheriting it.
 */
export const proxyNoProxyEnv = (proxy: ResolvedGitProxy): Record<string, string> => ({
  NO_PROXY: proxy.noProxy,
  no_proxy: proxy.noProxy,
});

/**
 * The environment a git child process needs, appended to whatever
 * `GIT_CONFIG_*` pairs the command already carries.
 *
 * Continuation, not replacement: one command may act on both TFS and GitHub,
 * and a device command already carries the caller's credential pairs. Returns
 * `env` untouched when there is no proxy, so a deployment without one behaves
 * exactly as it did before this feature existed.
 */
export const withGitProxyEnv = (
  env: Record<string, string> | undefined,
  proxy: ResolvedGitProxy | null | undefined,
): Record<string, string> => {
  if (!proxy) return { ...env };

  return withGitConfigEntries(env, proxyGitConfig(proxy), proxyNoProxyEnv(proxy));
};

const shellQuote = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;

/**
 * How many `GIT_CONFIG_*` slots the environment already spends, i.e. where a
 * proxy block has to start.
 *
 * An environment may itself declare `GIT_CONFIG_COUNT` (the type allows any
 * variable), and git reads exactly one count: numbering the proxy from zero on
 * top of it would silently replace those pairs. Callers that read this are the
 * sandbox script builders, which get a string and no database.
 */
export const gitConfigCountOf = (env: Record<string, string> | undefined): number => {
  const declared = Number(env?.GIT_CONFIG_COUNT);

  return Number.isInteger(declared) && declared > 0 ? declared : 0;
};

/**
 * The same fragment as `export` lines, for a path whose git runs inside a
 * shell script rather than as a child of this process.
 *
 * `baseIndex` is where this block's keys start, so a script that already
 * exported its own config pairs can continue the numbering instead of
 * overwriting `GIT_CONFIG_COUNT`. The returned `keys` lists exactly the
 * variable names this block wrote — a caller that later clears the *credential*
 * pairs uses them to restore the proxy without touching anything else.
 *
 * A `ponytail:` note on the callers: an exported value is part of the shell
 * command string, so the proxy password is visible in the sandbox's `ps` for
 * as long as the command runs. That is the pre-existing shape of this channel —
 * the TFS secret and the GitHub clone header already travel this way — and
 * fixing it means giving the sandbox a real env channel, which is out of scope
 * here. Recorded rather than silently accepted.
 */
export const gitProxyShellExports = (
  proxy: ResolvedGitProxy,
  baseIndex = 0,
): { count: number; exports: string[]; keys: string[] } => {
  const entries = proxyGitConfig(proxy);
  const keys = entries
    .flatMap((_, offset) => [
      `GIT_CONFIG_KEY_${baseIndex + offset}`,
      `GIT_CONFIG_VALUE_${baseIndex + offset}`,
    ])
    .concat('GIT_CONFIG_COUNT');
  const exports = [
    ...entries.flatMap(([key, value], offset) => [
      `export GIT_CONFIG_KEY_${baseIndex + offset}=${shellQuote(key)}`,
      `export GIT_CONFIG_VALUE_${baseIndex + offset}=${shellQuote(value)}`,
    ]),
    `export GIT_CONFIG_COUNT=${baseIndex + entries.length}`,
    ...Object.entries(proxyNoProxyEnv(proxy)).map(
      ([key, value]) => `export ${key}=${shellQuote(value)}`,
    ),
  ];

  return { count: entries.length, exports, keys };
};
