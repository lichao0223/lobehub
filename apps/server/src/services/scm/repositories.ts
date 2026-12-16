import type { ScmRepositoryListItem } from '@lobechat/types';
import debug from 'debug';
import pMap from 'p-map';
import { ProxyAgent } from 'undici';

import { resolveGitProxy } from '@/business/server/adminConsole/networkProxy';
import { ScmInstallationModel } from '@/database/models/scm';
import type { LobeChatDatabase } from '@/database/type';
import { scmEnv } from '@/envs/scm';

import { findGitHubInstallationFor } from './cloneCredential';
import {
  listGitHubInstallationRepositoryBranches,
  listGitHubInstallationRepositoryDetails,
} from './github/app';
import {
  listGitHubPatRepositories,
  listGitHubPatRepositoryBranches,
  resolveGitHubPatConnection,
  resolveGitHubPatToken,
} from './github/pat';

const log = debug('lobe-server:scm:repositories');

// Keep the dispatcher scoped to one picker operation, including token minting and pagination.
const withGitHubProxy = async <T>(
  db: LobeChatDatabase,
  run: (apiFetch?: typeof fetch) => Promise<T>,
) => {
  const proxy = await resolveGitProxy(db, { host: 'api.github.com' });
  if (!proxy) return run();

  // Undici sends hostnames to SOCKS5 but only recognizes the socks5: scheme.
  const dispatcher = new ProxyAgent(proxy.proxyUrl.replace(/^socks5h:/, 'socks5:'));
  try {
    return await run((input, init) => {
      const options = { ...init, dispatcher };
      return fetch(input, options);
    });
  } finally {
    await dispatcher.destroy();
  }
};

interface ScmScope {
  userId: string;
  workspaceId?: string | null;
}

/** GitHub could not be read at all; nothing was listed. */
export class ScmRepositoriesUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Could not list repositories from GitHub', { cause });
    this.name = 'ScmRepositoriesUnavailableError';
  }
}

/** Which channel answered the listing. */
export type ScmRepositoriesSource = 'app' | 'pat';

export interface ScmScopeRepositories {
  configured: boolean;
  installations: number;
  /** GitHub login the list belongs to; only a PAT answers with one. */
  login: string | null;
  repositories: ScmRepositoryListItem[];
  /**
   * The channel that answered: the App's installations, or the caller's own
   * Personal access token when the App has nothing to read. `app` also covers
   * the genuinely unconfigured case, where neither channel exists.
   */
  source: ScmRepositoriesSource;
  truncated: boolean;
}

const liveGitHubInstallations = async (db: LobeChatDatabase, scope: ScmScope) =>
  (await ScmInstallationModel.listByScope(db, scope)).filter(
    (item) => item.provider === 'github' && !item.suspendedAt,
  );

/** Most recently pushed first, the order every repository picker shows. */
const byRecentPush = (a: ScmRepositoryListItem, b: ScmRepositoryListItem) =>
  (b.pushedAt ?? '').localeCompare(a.pushedAt ?? '');

/**
 * Repositories this scope can read, most recently pushed first. Read through
 * the scope's live GitHub App installations when there are any, so the list is
 * exactly what a build from the pick can clone (see `resolveScmCloneCredential`).
 *
 * With no installation to read, the caller's own Personal access token is the
 * only credential a build here can clone with, so it answers instead. Same
 * precedence as `resolveScmCloneCredential`: installations first, then the
 * token.
 *
 * `configured` says the deployment has a way to connect at all, not that one
 * is in use: a GitHub App that nobody installed yet leaves it `true` (the
 * picker offers the install), while a deployment with neither an App nor a
 * token has no path to a repository and answers `false`.
 *
 * One installation failing (rate limit, revoked on GitHub before the webhook
 * lands) leaves the others listed; only when every one fails — or when the
 * token itself cannot be read — is {@link ScmRepositoriesUnavailableError}
 * raised, so the picker can say "could not load" rather than "this token sees
 * no repositories".
 */
export const listScopeGitHubRepositories = async (
  db: LobeChatDatabase,
  scope: ScmScope,
): Promise<ScmScopeRepositories> => {
  const appEnabled = scmEnv.ENABLED_GITHUB_APP;
  const installations = appEnabled ? await liveGitHubInstallations(db, scope) : [];

  if (installations.length > 0) {
    // Bounded fan-out: one GitHub request per installation, capped so a scope with
    // many installations cannot open an unbounded number of connections at once.
    const outcomes = await pMap(
      installations,
      async (item) => {
        try {
          const value = await withGitHubProxy(db, (apiFetch) =>
            listGitHubInstallationRepositoryDetails(item.installationId, { apiFetch }),
          );
          return { installationId: item.installationId, ok: true as const, value };
        } catch (error) {
          return { error, installationId: item.installationId, ok: false as const };
        }
      },
      { concurrency: 5 },
    );

    const byName = new Map<string, ScmRepositoryListItem>();
    const failures: unknown[] = [];
    let truncated = false;
    for (const outcome of outcomes) {
      if (!outcome.ok) {
        failures.push(outcome.error);
        console.error(
          '[scm:repositories] installation %s: %s',
          outcome.installationId,
          (outcome.error as Error)?.message,
        );
        continue;
      }
      truncated ||= outcome.value.truncated;
      for (const repo of outcome.value.repositories) byName.set(repo.fullName.toLowerCase(), repo);
    }
    if (failures.length === installations.length) {
      throw new ScmRepositoriesUnavailableError(failures[0]);
    }

    return {
      configured: true,
      installations: installations.length,
      login: null,
      repositories: [...byName.values()].sort(byRecentPush),
      source: 'app',
      truncated,
    };
  }

  const pat = await resolveGitHubPatConnection({ db, userId: scope.userId });
  if (!pat) {
    // An installable App is still a way forward even with nothing installed;
    // without one there is nothing this deployment could connect.
    return {
      configured: appEnabled,
      installations: 0,
      login: null,
      repositories: [],
      source: 'app',
      truncated: false,
    };
  }

  const listed = await withGitHubProxy(db, (apiFetch) =>
    listGitHubPatRepositories(pat.token, { apiFetch }),
  );
  // A failed call is not an empty account: the picker must offer a retry, not
  // tell the person their token cannot see anything.
  if (!listed) {
    throw new ScmRepositoriesUnavailableError(
      new Error(`${pat.login}'s Personal access token raised no repository list from GitHub`),
    );
  }

  log('listed %d repositories through %s', listed.repositories.length, pat.login);
  return {
    configured: true,
    installations: 0,
    login: pat.login,
    repositories: [...listed.repositories].sort(byRecentPush),
    source: 'pat',
    truncated: listed.truncated,
  };
};

/**
 * Branch names of one repository, through the scope's installation that was
 * granted it.
 *
 * With no installation granting the repository — or with no App configured at
 * all — the caller's own Personal access token answers instead, the same
 * precedence {@link listScopeGitHubRepositories} and `resolveScmCloneCredential`
 * use: an installation is a narrower grant and wins when it exists, and a
 * deployment with no App has only the token.
 *
 * `null` when neither channel can read the repository, which is not a failure:
 * the environment form falls back to typing the branch, and a branch that
 * cannot be listed may still be checked out. At `limit` the list may be
 * partial for either channel.
 */
export const listScopeGitHubRepositoryBranches = async (
  db: LobeChatDatabase,
  scope: ScmScope,
  params: { limit: number; repoFullName: string },
): Promise<string[] | null> => {
  // A scope-scoped read of the installations is meaningless on a deployment
  // without the App: there can be no row, and `liveGitHubInstallations` would
  // query for nothing.
  if (scmEnv.ENABLED_GITHUB_APP) {
    const installation = findGitHubInstallationFor(
      await liveGitHubInstallations(db, scope),
      params.repoFullName,
    );

    if (installation) {
      return withGitHubProxy(db, (apiFetch) =>
        listGitHubInstallationRepositoryBranches({
          apiFetch,
          installationId: installation.installationId,
          limit: params.limit,
          repoFullName: params.repoFullName,
        }),
      );
    }

    log('no installation in scope grants %s', params.repoFullName);
  }

  const token = await resolveGitHubPatToken({ db, userId: scope.userId });
  if (!token) {
    log('no installation and no token can list branches of %s', params.repoFullName);
    return null;
  }

  return withGitHubProxy(db, (apiFetch) =>
    listGitHubPatRepositoryBranches(token, {
      apiFetch,
      limit: params.limit,
      repoFullName: params.repoFullName,
    }),
  );
};
