import type { ScmRepositoryListItem } from '@lobechat/types';
import debug from 'debug';

import { ScmIdentityModel, ScmIdentityTakenError } from '@/database/models/scm';
import type { LobeChatDatabase } from '@/database/type';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

const log = debug('lobe-server:scm:github-pat');

/**
 * Where a Personal access token is verified. The same read the App's OAuth
 * exchange does, minus the App: a PAT answers it directly, and the login it
 * returns is the account the token belongs to, not the person who typed it.
 */
export const GITHUB_USER_ENDPOINT = 'https://api.github.com/user';

/** What a token verification may conclude. */
export type GitHubTokenRejection = 'invalid' | 'network';

export interface GitHubTokenVerification {
  /** `avatar_url`, when GitHub reports one. */
  avatarUrl?: string;
  /** `id`, stable across renames — the identity key. */
  externalUserId: string;
  login: string;
  /** `x-oauth-scopes` / `x-accepted-oauth-scopes` headers, when present. */
  scopes: string[];
  /** `exp` of a fine-grained token, when it has one. */
  tokenExpiresAt?: Date;
}

/**
 * Read who a Personal access token belongs to.
 *
 * Returns `{ ok: false, reason: 'invalid' }` for a token GitHub refuses (401)
 * and for one that authenticates but was made by an account without the
 * `read:user` scope it needs to read itself (403): both mean "this token does
 * not work for us", and telling them apart in the UI would only invite the
 * user to retry the same value. A transport failure is `network` so the
 * caller can say "try again" rather than "your token is wrong".
 *
 * Never logs the token, and never returns anything but the fields above.
 */
export const verifyGitHubToken = async (
  token: string,
): Promise<
  { ok: true; user: GitHubTokenVerification } | { ok: false; reason: GitHubTokenRejection }
> => {
  let response: Response;
  try {
    response = await fetch(GITHUB_USER_ENDPOINT, {
      headers: githubApiHeaders(token),
      method: 'GET',
    });
  } catch (error) {
    // By shape, never by content — this is the path that holds the token.
    log('verifying a GitHub token failed: %s', (error as Error)?.name ?? 'unknown');
    return { ok: false, reason: 'network' };
  }

  if (response.status === 401 || response.status === 403) {
    log('GitHub refused a token: status %d', response.status);
    return { ok: false, reason: 'invalid' };
  }
  if (!response.ok) {
    log('GitHub token verification returned status %d', response.status);
    return { ok: false, reason: 'network' };
  }

  const data = (await response.json().catch(() => null)) as {
    avatar_url?: string;
    id?: number;
    login?: string;
  } | null;
  if (!data?.login || data.id === undefined) {
    log('GitHub token verification returned no account');
    return { ok: false, reason: 'invalid' };
  }

  const scopes = (response.headers.get('x-oauth-scopes') ?? '')
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);

  return {
    ok: true,
    user: {
      avatarUrl: data.avatar_url,
      externalUserId: String(data.id),
      login: data.login,
      scopes,
      tokenExpiresAt: tokenExpiry(response),
    },
  };
};

/**
 * A fine-grained token states its own expiry (`github-authentication-token-expiration`)
 * and a classic one does not; a classic token lives until it is revoked, which
 * is why the column stays empty for it.
 */
const tokenExpiry = (response: Response): Date | undefined => {
  const header = response.headers.get('github-authentication-token-expiration');
  if (!header) return undefined;
  const parsed = new Date(header);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

/** The public shape of a PAT connection. Never carries the token itself. */
export interface GitHubPatStatus {
  /** `externalLogin` of the stored row, if this user has one. */
  connected: boolean;
  login: string | null;
  /** When the stored token was last written. */
  updatedAt: string | null;
}

/**
 * A user's GitHub Personal access token, stored where the App's user token
 * would be: one `scm_identities` row per provider, credentials encrypted.
 *
 * The two channels are mutually exclusive by construction — the provider is
 * `github` and the table allows one row per (provider, user) — so a user is
 * either on the App or on a PAT, never both. Connecting a PAT after the App
 * therefore replaces it, and the settings page states that before the token
 * is typed.
 *
 * Personal only: a workspace never shares one account's token with its
 * members, which is why there is no `workspaceId` here.
 */
export class GitHubPatService {
  constructor(
    private db: LobeChatDatabase,
    private userId: string,
  ) {}

  /** What the connector page renders. Reads no credential, so it needs no gatekeeper. */
  async status(): Promise<GitHubPatStatus> {
    const identity = await ScmIdentityModel.findByUser(this.db, 'github', this.userId);
    // A row written by the App's install callback has an OAuth token, not a
    // PAT. Reporting it as this connection would tell the user their PAT works
    // when what actually clones is an App token that is about to expire.
    const isPat = identity?.metadata?.tokenSource === 'pat';
    if (!identity || !isPat) return { connected: false, login: null, updatedAt: null };

    return {
      connected: true,
      login: identity.externalLogin,
      updatedAt: identity.updatedAt.toISOString(),
    };
  }

  /**
   * Verify the token against GitHub and store it. Throws with a stable code
   * the router turns into a readable message:
   *
   * - `GITHUB_PAT_INVALID` — GitHub refused it (401/403), or could not be reached;
   * - `GITHUB_PAT_IDENTITY_TAKEN` — the GitHub account is already bound to a different LobeHub user.
   */
  async connect(token: string): Promise<GitHubPatStatus> {
    const verified = await verifyGitHubToken(token);
    if (!verified.ok) throw new PatConnectError(verified.reason);

    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    try {
      await ScmIdentityModel.upsert(
        this.db,
        {
          credentials: { accessToken: token },
          externalLogin: verified.user.login,
          externalUserId: verified.user.externalUserId,
          metadata: {
            avatarUrl: verified.user.avatarUrl,
            scopes: verified.user.scopes,
            tokenSource: 'pat',
          },
          provider: 'github',
          tokenExpiresAt: verified.user.tokenExpiresAt ?? null,
          userId: this.userId,
        },
        gateKeeper,
      );
    } catch (error) {
      if (error instanceof ScmIdentityTakenError) throw new PatConnectError('identityTaken');

      // The unique index is what actually enforces one-to-one; a lost race
      // arrives with no owner to find, and both shapes mean the same thing
      // to the person in front of the form.
      const owner = await ScmIdentityModel.findByExternalUser(
        this.db,
        'github',
        verified.user.externalUserId,
      );
      if (owner && owner.userId !== this.userId) throw new PatConnectError('identityTaken');
      throw error;
    }

    return this.status();
  }

  async disconnect(): Promise<void> {
    await ScmIdentityModel.disconnect(this.db, 'github', this.userId);
  }

  /**
   * The stored token, decrypted, for a caller about to use it — a clone
   * credential or a device environment. `null` when there is no PAT; an App
   * identity is not this service's to hand out.
   *
   * Never log the result.
   */
  async token(): Promise<string | null> {
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey().catch(() => undefined);
    let identity: Awaited<ReturnType<typeof ScmIdentityModel.findByUser>>;
    try {
      identity = await ScmIdentityModel.findByUser(this.db, 'github', this.userId, gateKeeper);
    } catch (error) {
      // A rotated KEY_VAULTS_SECRET makes an old row undecryptable. That is
      // "no token", not a reason to fail whatever asked for one.
      log('could not decrypt the stored GitHub identity: %s', (error as Error)?.name);
      return null;
    }
    if (!identity?.credentials?.accessToken) return null;
    if (identity.metadata?.tokenSource !== 'pat') return null;
    return identity.credentials.accessToken;
  }
}

/**
 * A PAT connection failure, with a code the router maps to i18n. Kept as its
 * own type so the router does not have to match on message text.
 */
export class PatConnectError extends Error {
  constructor(public readonly reason: 'invalid' | 'network' | 'identityTaken') {
    super(
      reason === 'identityTaken'
        ? 'GITHUB_PAT_IDENTITY_TAKEN'
        : reason === 'network'
          ? 'GITHUB_PAT_UNREACHABLE'
          : 'GITHUB_PAT_INVALID',
    );
  }
}

/**
 * What every GitHub REST call from this module sends. One place, so a new
 * endpoint cannot quietly omit the API version or the agent GitHub asks for,
 * and so no caller is tempted to build a header out of the token itself.
 */
const githubApiHeaders = (token: string) => ({
  'Accept': 'application/vnd.github+json',
  'Authorization': `Bearer ${token}`,
  'User-Agent': 'LobeHub',
  'X-GitHub-Api-Version': '2022-11-28',
});

/** Where a token lists the repositories its owner can see. */
export const GITHUB_USER_REPOSITORIES_ENDPOINT = 'https://api.github.com/user/repos';

/** GitHub's ceiling per page for this endpoint; the walk is bounded by `limit`. */
const PAT_REPOSITORY_PAGE_SIZE = 100;

/** Same ceiling the installation listing uses, so both pickers truncate alike. */
const PAT_REPOSITORY_LIMIT = 500;

/**
 * The repositories a Personal access token can read, most recently pushed
 * first, with what a picker shows.
 *
 * The token's own `/user/repos` is the whole grant: owner, collaborator and
 * organization member alike, which is exactly what that token can clone. The
 * App path cannot reuse this — an installation enumerates a different set —
 * so it stays a separate call with the same shape.
 *
 * `null` means the call failed (transport, 401/403, 5xx, a body that is not a
 * list); an empty list means the token genuinely sees nothing. The caller
 * must keep the two apart: reporting a failure as "your token sees no
 * repositories" would blame the token for a network problem.
 *
 * Bounded by `limit` because a person with many organization memberships can
 * reach thousands; `truncated` says a repository may be missing from the
 * choices. Walks `per_page=100` pages until the ceiling.
 *
 * Never logs the token — only the shape of a failure.
 */
export const listGitHubPatRepositories = async (
  token: string,
  {
    apiFetch = fetch,
    limit = PAT_REPOSITORY_LIMIT,
  }: { apiFetch?: typeof fetch; limit?: number } = {},
): Promise<{ repositories: ScmRepositoryListItem[]; truncated: boolean } | null> => {
  const repositories: ScmRepositoryListItem[] = [];
  // One page past the ceiling is what proves a truncation, hence the `+ 1`.
  const maxPage = Math.ceil(limit / PAT_REPOSITORY_PAGE_SIZE) + 1;

  for (let page = 1; page <= maxPage && repositories.length <= limit; page++) {
    const url = new URL(GITHUB_USER_REPOSITORIES_ENDPOINT);
    url.searchParams.set('affiliation', 'owner,collaborator,organization_member');
    url.searchParams.set('direction', 'desc');
    url.searchParams.set('page', String(page));
    url.searchParams.set('per_page', String(PAT_REPOSITORY_PAGE_SIZE));
    url.searchParams.set('sort', 'pushed');

    let response: Response;
    try {
      response = await apiFetch(url.toString(), {
        headers: githubApiHeaders(token),
        method: 'GET',
      });
    } catch (error) {
      log(
        'listing repositories for a GitHub token failed to reach GitHub: %s',
        (error as Error)?.name ?? 'unknown',
      );
      return null;
    }

    if (!response.ok) {
      log('listing repositories for a GitHub token returned status %d', response.status);
      return null;
    }

    const data = (await response.json().catch(() => null)) as
      | {
          default_branch?: string;
          description?: string | null;
          full_name?: string;
          html_url?: string;
          owner?: { avatar_url?: string } | null;
          private?: boolean;
          pushed_at?: string | null;
        }[]
      | null;
    if (!Array.isArray(data)) {
      log('listing repositories for a GitHub token returned no repository list');
      return null;
    }

    for (const repo of data) {
      if (!repo.full_name) continue;
      repositories.push({
        defaultBranch: repo.default_branch ?? 'main',
        description: repo.description ?? null,
        fullName: repo.full_name,
        htmlUrl: repo.html_url ?? `https://github.com/${repo.full_name}`,
        ownerAvatarUrl: repo.owner?.avatar_url ?? null,
        private: !!repo.private,
        pushedAt: repo.pushed_at ?? null,
      });
    }

    if (data.length < PAT_REPOSITORY_PAGE_SIZE) break;
  }

  return { repositories: repositories.slice(0, limit), truncated: repositories.length > limit };
};

/**
 * Where a token reads the branches of one repository.
 *
 * `{owner}` and `{repo}` are filled in by the caller rather than concatenated
 * into the path here, so the same escaping rules apply to both segments.
 */
export const GITHUB_REPOSITORY_BRANCHES_ENDPOINT = 'https://api.github.com/repos';

/** GitHub's ceiling per page for the branches endpoint. */
const PAT_BRANCH_PAGE_SIZE = 100;

/**
 * The branch names of one repository, as a Personal access token sees them.
 *
 * The same call the App path makes (`listGitHubInstallationRepositoryBranches`),
 * answered by the token instead of an installation: a deployment with no App
 * has no installation to ask, and the picker it feeds should offer a real list
 * rather than fall back to typing.
 *
 * `null` means the repository is not readable with this token — GitHub answers
 * 404 both for a repository that does not exist and for one the token cannot
 * see, and neither is an error the picker can act on: it offers typing
 * instead. A transport failure or a 5xx is also `null`, for the same reason the
 * form must keep working; it is logged by shape so the difference is
 * diagnosable.
 *
 * Walks `per_page=100` pages until `limit`, because a repository can have
 * thousands of branches and one page would silently hide the rest.
 *
 * Never logs the token — only the shape of a failure.
 */
export const listGitHubPatRepositoryBranches = async (
  token: string,
  params: { apiFetch?: typeof fetch; limit: number; repoFullName: string },
): Promise<string[] | null> => {
  const [owner, repo] = params.repoFullName.split('/');
  if (!owner || !repo) {
    log('asked for branches of a repository with no owner segment: %s', params.repoFullName);
    return null;
  }

  const root = `${GITHUB_REPOSITORY_BRANCHES_ENDPOINT}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`;
  const names: string[] = [];
  // One page past the ceiling is what proves a truncation, hence the `+ 1`.
  const maxPage = Math.ceil(params.limit / PAT_BRANCH_PAGE_SIZE) + 1;

  for (let page = 1; page <= maxPage && names.length <= params.limit; page++) {
    const url = new URL(root);
    url.searchParams.set('page', String(page));
    url.searchParams.set('per_page', String(PAT_BRANCH_PAGE_SIZE));

    let response: Response;
    try {
      response = await (params.apiFetch ?? fetch)(url.toString(), {
        headers: githubApiHeaders(token),
        method: 'GET',
      });
    } catch (error) {
      log(
        'listing branches for a GitHub token failed to reach GitHub: %s',
        (error as Error)?.name ?? 'unknown',
      );
      return null;
    }

    // 404 is the answer for "no such repository" and for "not yours" alike;
    // both mean this picker has nothing to offer, not that something broke.
    if (!response.ok) {
      log(
        'listing branches for a GitHub token returned status %d for %s',
        response.status,
        params.repoFullName,
      );
      return null;
    }

    const data = (await response.json().catch(() => null)) as { name?: string }[] | null;
    if (!Array.isArray(data)) {
      log('listing branches for a GitHub token returned no branch list');
      return null;
    }

    for (const branch of data) if (branch.name) names.push(branch.name);
    if (data.length < PAT_BRANCH_PAGE_SIZE) break;
  }

  return names.slice(0, params.limit);
};

/**
 * The login and token of this user's PAT connection, or `null` when there is
 * none.
 *
 * A caller listing repositories needs both: the token to ask GitHub, the
 * login to say which account the list belongs to. Reading them together keeps
 * that pairing in one place instead of two lookups that could disagree.
 *
 * Never returns a token to a client, and never logs one.
 */
export const resolveGitHubPatConnection = async (params: {
  db: LobeChatDatabase;
  userId: string;
}): Promise<{ login: string; token: string } | null> => {
  try {
    const service = new GitHubPatService(params.db, params.userId);
    const status = await service.status();
    if (!status.connected || !status.login) return null;

    const token = await service.token();
    if (!token) return null;

    return { login: status.login, token };
  } catch (error) {
    log('could not read a stored GitHub PAT: %s', (error as Error)?.name ?? 'unknown');
    return null;
  }
};

/**
 * The token a clone should authenticate with, when this user has a PAT.
 *
 * Separate from {@link GitHubPatService} because the clone paths have a db and
 * a userId and nothing else — no request context, no router — and because a
 * failure here must never fail the build: a token that cannot be decrypted
 * behaves exactly like no token at all.
 */
export const resolveGitHubPatToken = async (params: {
  db: LobeChatDatabase;
  userId: string;
}): Promise<string | null> => {
  try {
    return await new GitHubPatService(params.db, params.userId).token();
  } catch (error) {
    log('could not read a stored GitHub PAT: %s', (error as Error)?.name ?? 'unknown');
    return null;
  }
};

/**
 * The variables a sandbox needs so its shell — and any agent it starts — can
 * push and open pull requests with the caller's token, not only clone: a
 * credential attached to one clone command would be gone by the next call.
 *
 * `GITHUB_TOKEN` alone, deliberately. The git credential itself rides in the
 * clone credential, which is scoped to the checkout; a git-config header in
 * every command's environment would be one more place the token can appear in
 * a transcript or a process listing.
 *
 * Never throws; no PAT means the environment is unchanged.
 */
export const resolveGitHubPatEnv = async (params: {
  db: LobeChatDatabase;
  userId: string;
}): Promise<Record<string, string> | undefined> => {
  const token = await resolveGitHubPatToken(params);
  return token ? { GITHUB_TOKEN: token } : undefined;
};
