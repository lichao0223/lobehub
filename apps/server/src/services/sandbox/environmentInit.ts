import {
  type EnvironmentConfiguration,
  layoutRepositorySources,
  type TfsCredentials,
  withRepositorySetup,
} from '@lobechat/types';

import type { ResolvedGitProxy } from '@/business/server/adminConsole/networkProxy';
import { gitConfigCountOf, gitProxyShellExports } from '@/server/services/networkProxy/gitEnv';
import type { ScmCloneCredential } from '@/server/services/scm/cloneCredential';
import { tfsGitCredentialConfig } from '@/server/services/tfs/gitCommand';

/** Long enough for a shallow clone and a dependency install. */
export const SANDBOX_ENVIRONMENT_INIT_TIMEOUT_MS = 600_000;

/**
 * Where a sandbox records the folders it initialized: under its home, never in
 * the folder — the folder holds only what the repository and setup put there.
 */
export const SANDBOX_ENVIRONMENT_STATE_DIR = '.lobe/environments';

/** Printed first by a run that did something, so a no-op is told apart without parsing. */
export const SANDBOX_ENVIRONMENT_RAN_LINE = '__lobe_environment_ran';

/**
 * What a working directory is initialized from: an environment's repository
 * and setup, plus the variables both of them — and every command the
 * conversation runs afterwards — see. Nothing is tracked once it has run, in
 * the database or in the folder.
 */
export interface SandboxInitialization {
  /** Failed personal authorization must stop checkout instead of using ambient credentials. */
  authorizationError?: 'sharedDrive' | 'unavailable';
  bootstrapCommand?: string;
  /**
   * A header git sends for one URL prefix, so a private repository clones: a
   * short-lived, repository-scoped token from the GitHub App installation, as
   * a build used to get. Resolved per run and never stored.
   */
  cloneCredential?: ScmCloneCredential | { tfs: TfsCredentials; urlPrefix: string };
  /** One per repository when the environment checks out several GitHub repositories. */
  cloneCredentials?: { header: string; urlPrefix: string }[];
  env?: Record<string, string>;
  environmentId: string;
  name: string;
  /**
   * The deployment's git proxy, when one is configured. Exported for the
   * clones below and — this is the part the credential does NOT get — left
   * standing after them, because the checkout it produced is pushed to hours
   * later and would fail from a machine that cannot reach github.com directly.
   *
   * Set by the caller that resolved it: this module builds a string and reads
   * no database.
   */
  proxy?: ResolvedGitProxy;
  sources: { path?: string; ref?: string; url: string }[];
}

const shellQuote = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;

const ENV_NAME = /^[A-Z_]\w*$/i;

/**
 * The initialization an environment asks for, or `undefined` when it asks for
 * nothing — no repository, no setup and no variables — so picking an empty
 * definition runs nothing. One that only declares variables is kept: they are
 * exported into every command, even with nothing to clone or set up.
 *
 * Only git sources: a `files` source belongs to the release before folders on
 * the drive replaced it, and has no meaning in a folder that already is one.
 */
export const toSandboxInitialization = (environment: {
  configuration?: EnvironmentConfiguration | null;
  id: string;
  name: string;
}): SandboxInitialization | undefined => {
  // Each repository's own setup folded into the one setup command.
  const configuration = withRepositorySetup(environment.configuration ?? {});
  // One repository at the top, several side by side — see `layoutRepositorySources`.
  const sources = layoutRepositorySources(configuration.sources ?? []).flatMap((source) =>
    source.kind === 'git' && source.url
      ? [
          {
            url: source.url,
            ...(source.ref && { ref: source.ref }),
            ...(source.path && { path: source.path }),
          },
        ]
      : [],
  );
  const bootstrapCommand = configuration.bootstrapCommand?.trim() || undefined;
  const env =
    configuration.env && Object.keys(configuration.env).length > 0 ? configuration.env : undefined;
  if (sources.length === 0 && !bootstrapCommand && !env) return undefined;

  return {
    environmentId: environment.id,
    name: environment.name,
    sources,
    ...(bootstrapCommand && { bootstrapCommand }),
    ...(env && { env }),
  };
};

/** Whether applying the environment does anything to the folder: a clone or a setup to run. */
export const hasEnvironmentInitWork = (init: SandboxInitialization): boolean =>
  init.sources.length > 0 || !!init.bootstrapCommand;

const toExports = (env: Record<string, string> | undefined): string[] =>
  Object.entries(env ?? {})
    .filter(([key]) => ENV_NAME.test(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);

/**
 * A conversation's shell command with the environment's variables exported in
 * front of it.
 *
 * Every tool call starts a fresh shell, so the variables are put in front of
 * each command rather than set once: a value exported by the initializer, or
 * by an earlier call, is gone by the next one. In front, so the command can
 * still override one for itself. The command is unchanged when the
 * environment declares none and no proxy is configured.
 *
 * The proxy is in front too, and that is the point of it being here: the
 * checkout the initializer produced is pushed to much later, from a command
 * with no relationship to that first shell.
 */
export const withEnvironmentVariables = (
  command: string,
  env: Record<string, string> | undefined,
  proxy?: ResolvedGitProxy,
): string => {
  const proxyBlock = proxy ? gitProxyShellExports(proxy, gitConfigCountOf(env)) : undefined;
  const exports = toExports(env);
  if (!proxyBlock && exports.length === 0) return command;

  return `${[...exports, ...(proxyBlock?.exports ?? [])].join('\n')}\n${command}`;
};

/** A destination inside the working directory, or `undefined` for a path that would leave it. */
const safeDestination = (path: string | undefined): string | undefined => {
  const value = (path ?? '.').trim() || '.';
  if (value.startsWith('/') || value.split('/').includes('..')) return undefined;

  return value;
};

/**
 * One idempotent shell command that applies an environment to the current
 * directory: clone each repository, then run setup.
 *
 * Nothing is written into the folder to say it was initialized. An empty
 * folder is initialized; a folder that holds anything is left alone, silently:
 * either an earlier run filled it, or it holds someone's work that a clone
 * would mix with and setup does not expect.
 *
 * Each run is also recorded in the sandbox itself, outside the folder, keyed
 * by the folder and the environment: a setup that installs globally writes
 * nothing into the folder, and without the record it would rerun on every
 * tool call, as each one starts a fresh service. A failed run is recorded too,
 * so it is not retried on every call either. The record goes with the
 * sandbox — and so do global installs — so a new sandbox initializes again.
 *
 * The variables are exported in a subshell, so they reach clone and setup
 * here; the commands the conversation runs afterwards get them from
 * {@link withEnvironmentVariables}, not from this shell.
 */
export const buildSandboxEnvironmentInitCommand = (init: SandboxInitialization): string => {
  if (init.authorizationError) {
    const message =
      init.authorizationError === 'sharedDrive'
        ? 'Choose a personal working directory to check out this TFS repository.'
        : 'TFS authorization unavailable. Connect your personal TFS account in Settings > Integrations.';
    return `echo ${SANDBOX_ENVIRONMENT_RAN_LINE}\necho ${shellQuote(message)}`;
  }
  const label = shellQuote(init.name);

  // The environment's own variables first — they may themselves spend
  // `GIT_CONFIG_*` slots — and the proxy after them, so its `GIT_CONFIG_COUNT`
  // is the one that stands. It is also what the clone credential below numbers
  // from: git reads a single count, so two independently numbered blocks would
  // silently drop whichever came first.
  const proxyBlock = init.proxy
    ? gitProxyShellExports(init.proxy, gitConfigCountOf(init.env))
    : undefined;
  const exports = [...toExports(init.env), ...(proxyBlock?.exports ?? [])];

  // Each repository fills a destination of its own, and only when that one is
  // still empty. A repository left at the top of the working directory keeps
  // the old rule — the folder itself must be empty, so a folder that already
  // holds someone's work is left alone — while side-by-side checkouts fill in
  // the ones that are missing and leave the rest untouched.
  const clones = init.sources.map((source, index) => {
    const destination = safeDestination(source.path);
    if (!destination)
      return {
        needs: '__lobe_needs=1',
        step: `echo ${shellQuote(`Skipped a repository with an unusable path: ${source.path}`)}`,
      };

    const branch = source.ref ? ` --branch ${shellQuote(source.ref)}` : '';
    const url = shellQuote(source.url);
    // Cloned beside the directory and copied in, so a second repository can
    // land in a sub-path of a directory the first one already filled; the
    // checkout's own `.git` comes along.
    const staging = `"$__lobe_tmp/${index}"`;
    const target = shellQuote(destination);
    const isEmpty = `[ -z "$(ls -A ${target} 2>/dev/null)" ]`;

    return {
      needs: `if ${isEmpty}; then __lobe_needs=1; fi`,
      step: [
        `if ${isEmpty}; then`,
        `  ${[
          `git clone --depth 1${branch} ${url} ${staging}`,
          `mkdir -p ${target}`,
          `cp -a ${staging}/. ${target}/`,
          `__lobe_cloned=1`,
        ].join(' && ')}`,
        `fi`,
      ].join('\n'),
    };
  });

  // Given to git through its environment for the clones alone, and unset
  // before setup runs: nothing writes it to disk or into the checkout's
  // `.git/config`, and setup — or a command after it — cannot read it back.
  // One entry per repository when there are several, each scoped to its url.
  //
  // The proxy is the exception to "unset before setup": it keeps standing,
  // because setup installs and the checkout is pushed to long after this shell
  // is gone. So the credential is numbered ABOVE the proxy's slots
  // (`credentialBase`) and its teardown restores the count instead of clearing
  // it. Numbering both blocks from 0 is what would break: git reads one
  // `GIT_CONFIG_COUNT`, so the second block's pairs would land on top of the
  // first's.
  const cloneCredentials = [
    ...(init.cloneCredentials ?? []),
    ...(init.cloneCredential && !('tfs' in init.cloneCredential) ? [init.cloneCredential] : []),
  ];
  const tfsCredential =
    init.cloneCredential && 'tfs' in init.cloneCredential ? init.cloneCredential : undefined;
  const config = tfsCredential ? tfsGitCredentialConfig(tfsCredential) : undefined;
  const credentialBase = gitConfigCountOf(init.env) + (proxyBlock?.count ?? 0);
  const credentialPairs =
    config ??
    cloneCredentials.map((item): [string, string] => [
      `http.${item.urlPrefix}.extraHeader`,
      item.header,
    ]);
  const credential =
    (cloneCredentials.length > 0 || !!config) && clones.length > 0
      ? {
          set: [
            ...(config ? [`export GIT_TERMINAL_PROMPT=0`] : []),
            ...credentialPairs.flatMap(([key, value], offset) => [
              `export GIT_CONFIG_KEY_${credentialBase + offset}=${shellQuote(key)}`,
              `export GIT_CONFIG_VALUE_${credentialBase + offset}=${shellQuote(value)}`,
            ]),
            `export GIT_CONFIG_COUNT=${credentialBase + credentialPairs.length}`,
          ],
          // Restore the proxy's count, or drop the variable when there was
          // nothing below the credential to keep — an empty `GIT_CONFIG_COUNT`
          // is not "no extra config", git refuses to parse it.
          unset: [
            [
              `unset GIT_TERMINAL_PROMPT`,
              ...credentialPairs.map(
                (_, offset) =>
                  `GIT_CONFIG_KEY_${credentialBase + offset} GIT_CONFIG_VALUE_${credentialBase + offset}`,
              ),
            ].join(' '),
            credentialBase > 0
              ? `export GIT_CONFIG_COUNT=${credentialBase}`
              : `unset GIT_CONFIG_COUNT`,
          ],
        }
      : { set: [], unset: [] };

  // Only when there is something to clone, and removed however the subshell
  // ends: a second copy of every repository would otherwise stay in the
  // sandbox, one more for each failed attempt.
  const staging =
    clones.length > 0 ? [`__lobe_tmp="$(mktemp -d)"`, `trap 'rm -rf "$__lobe_tmp"' EXIT`] : [];

  const steps = [
    // Nothing secret is echoed by a caller that turned tracing on. The proxy
    // URL carries the password, so it belongs on this side of the line too.
    ...(tfsCredential || proxyBlock ? ['set +x'] : []),
    // The environment's own variables and the proxy, both before the credential
    // and both numbered above it — see `credentialBase`. They used to be
    // emitted after the clone when a TFS credential was involved, because the
    // credential numbered from 0 and would have overwritten them; with the
    // numbering fixed there is nothing left to defer.
    ...exports,
    ...staging,
    ...credential.set,
    ...clones.map((clone) => clone.step),
    ...credential.unset,
    // Setup follows a clone, or the first run of an environment that clones
    // nothing. It does not rerun just because one missing checkout was filled
    // in later.
    ...(init.bootstrapCommand
      ? [
          [
            `if [ "\${__lobe_cloned:-0}" = 1 ] || [ ! -e "$__lobe_state" ]; then`,
            init.bootstrapCommand,
            `fi`,
          ].join('\n'),
        ]
      : []),
  ];

  // Chained with `&&` inside one subshell — a subshell used as an `if`
  // condition, so `set -e` alone would let a failure through. The first
  // failure stops what follows and becomes the subshell's status.
  const body = `( set -e; ${steps.join(' && ')} )`;

  const record = `"\${HOME:-/tmp}/${SANDBOX_ENVIRONMENT_STATE_DIR}"`;
  const key = `"$(printf '%s|%s' "$PWD" ${shellQuote(init.environmentId)} | cksum | cut -d ' ' -f 1)"`;

  // A successful run that clones always leaves the checkout in the folder, so a
  // `done` record beside an empty folder is stale: the folder was emptied or
  // made again — a project checkout recreated after someone removed it — while
  // the sandbox lived on. That folder is initialized again. A failed run's
  // record still holds, so a broken clone is not retried on every call, and a
  // setup with nothing to clone keeps relying on its record alone.
  const staleWhenEmpty = tfsCredential
    ? ' || true'
    : init.sources.length > 0
      ? ` || [ "$(cat "$__lobe_state" 2>/dev/null)" = done ]`
      : '';

  return [
    `__lobe_state=${record}/${key}`,
    '__lobe_needs=0',
    ...(init.sources.length > 0
      ? clones.map((clone) => clone.needs)
      : ['if [ -z "$(ls -A . 2>/dev/null)" ]; then __lobe_needs=1; fi']),
    `if [ "$__lobe_needs" = 1 ] && { [ ! -e "$__lobe_state" ]${staleWhenEmpty}; }; then`,
    `  echo ${SANDBOX_ENVIRONMENT_RAN_LINE}`,
    `  mkdir -p ${record}`,
    `  if ${body}; then`,
    `    echo done > "$__lobe_state"`,
    `    echo "Initialized from the environment "${label}"."`,
    `  else`,
    `    __lobe_status=$?`,
    `    echo failed > "$__lobe_state"`,
    `    echo "Initializing from the environment "${label}" failed (exit $__lobe_status)."`,
    `  fi`,
    `fi`,
  ].join('\n');
};

/** Whether the command's output says it ran, rather than finding the folder initialized. */
export const environmentInitRan = (stdout: string | undefined): boolean =>
  !!stdout && stdout.split('\n').some((line) => line.trim() === SANDBOX_ENVIRONMENT_RAN_LINE);

/** The run's own output, without the line that only says it ran. */
export const environmentInitReport = (stdout: string | undefined): string =>
  (stdout ?? '')
    .split('\n')
    .filter((line) => line.trim() !== SANDBOX_ENVIRONMENT_RAN_LINE)
    .join('\n')
    .trim();
