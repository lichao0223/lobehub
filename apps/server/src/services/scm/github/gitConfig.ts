/** The one host a Personal access token is a credential for. Same literal `githubRepositoryOf` matches. */
const GITHUB_HOST = 'https://github.com';

/**
 * A git credential helper that answers with the token from the environment.
 *
 * The helper string itself holds no secret: it reads `GITHUB_TOKEN` when git
 * asks, so the token never enters a git config file, a checkout's
 * `.git/config`, or a snapshot. `credential.helper` is cleared first because
 * it is a multi-valued key — without the reset, an osxkeychain or
 * manager-core helper carried in by a sandbox image would answer first with
 * whatever account that machine already had.
 *
 * git invokes the helper for `get`, `store` and `erase`; answering every one
 * of them is harmless (the last two ignore the output):
 * https://git-scm.com/docs/gitcredentials#_custom_helpers
 */
export const GITHUB_PAT_CREDENTIAL_HELPER =
  '!f() { echo username=x-access-token; echo password=$GITHUB_TOKEN; }; f';

/**
 * The `git config` pairs that make git authenticate to github.com with the
 * token held in `GITHUB_TOKEN`.
 *
 * Deliberately carries no token value: whether these land in a device
 * command's environment or in a sandbox's exported variables, the only copy of
 * the secret is the `GITHUB_TOKEN` entry beside them.
 *
 * Only `https://github.com/…` remotes use this. An SSH remote ignores it
 * entirely and may still work where the machine holds a key — which is why
 * verifying this path has to assert the remote url as well as the outcome.
 */
export const githubPatGitConfig = (): [string, string][] => [
  ['credential.helper', ''],
  [`credential.${GITHUB_HOST}.helper`, GITHUB_PAT_CREDENTIAL_HELPER],
];

/** What both the sandbox and the device set alongside {@link githubPatGitConfig}. */
export const GITHUB_PAT_GIT_ENV: Record<string, string> = {
  // Never fall through to an interactive prompt: neither surface has a
  // terminal, and a wrong token would otherwise hang until the call times out.
  GIT_TERMINAL_PROMPT: '0',
};

/** The `GIT_CONFIG_*` variables git reads, for one ordered list of pairs. */
export const gitConfigEnv = (entries: [string, string][]): Record<string, string> =>
  entries.length === 0
    ? {}
    : {
        GIT_CONFIG_COUNT: String(entries.length),
        ...Object.fromEntries(
          entries.flatMap(([key, value], index) => [
            [`GIT_CONFIG_KEY_${index}`, key],
            [`GIT_CONFIG_VALUE_${index}`, value],
          ]),
        ),
      };

/**
 * Append `entries` to whatever `GIT_CONFIG_*` pairs `env` already carries, and
 * return the new env.
 *
 * A device command may need two credentials at once — the TFS account for a
 * TFS checkout and the GitHub token for a GitHub one — and git reads exactly
 * one `GIT_CONFIG_COUNT`, so the second set is numbered after the first
 * instead of written beside it. Existing pairs are re-emitted from scratch so a
 * stale count in `env` cannot disagree with the keys.
 */
export const withGitConfigEntries = (
  env: Record<string, string> | undefined,
  entries: [string, string][],
  extraEnv: Record<string, string> = {},
): Record<string, string> => {
  const base: Record<string, string> = { ...env };
  const existing: [string, string][] = [];
  const count = Number(base.GIT_CONFIG_COUNT ?? 0);
  for (let index = 0; index < count; index++) {
    const key = base[`GIT_CONFIG_KEY_${index}`];
    const value = base[`GIT_CONFIG_VALUE_${index}`];
    if (key !== undefined && value !== undefined) existing.push([key, value]);
    delete base[`GIT_CONFIG_KEY_${index}`];
    delete base[`GIT_CONFIG_VALUE_${index}`];
  }
  delete base.GIT_CONFIG_COUNT;

  return { ...base, ...extraEnv, ...gitConfigEnv([...existing, ...entries]) };
};
