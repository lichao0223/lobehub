// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel } from '@/database/models/scm';
import { scmIdentities, users } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import {
  GitHubPatService,
  listGitHubPatRepositories,
  listGitHubPatRepositoryBranches,
  PatConnectError,
  resolveGitHubPatConnection,
  resolveGitHubPatToken,
  verifyGitHubToken,
} from '../pat';

const db = await getTestDB();
const userId = 'github-pat-a';
const otherUserId = 'github-pat-b';
const token = 'fake-pat-testonlytokenvalue0123456789abcdef';
const service = new GitHubPatService(db, userId);
const other = new GitHubPatService(db, otherUserId);

const jsonResponse = (
  body: unknown,
  init: { headers?: Record<string, string>; status?: number } = {},
) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', ...init.headers },
    status: init.status ?? 200,
  });

const fetchMock = vi.fn();

beforeEach(async () => {
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  // A fresh Response per call: a body can only be read once, and several
  // assertions in one test verify the same token twice.
  fetchMock.mockImplementation(async () =>
    jsonResponse(
      { avatar_url: 'https://a/b.png', id: 4242, login: 'octocat' },
      { headers: { 'x-oauth-scopes': 'repo, read:user' } },
    ),
  );
  await db
    .insert(users)
    .values([{ id: userId }, { id: otherUserId }])
    .onConflictDoNothing();
});

afterEach(async () => {
  await db.delete(scmIdentities).where(eq(scmIdentities.provider, 'github'));
  await db.delete(users).where(eq(users.id, userId));
  await db.delete(users).where(eq(users.id, otherUserId));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('verifyGitHubToken', () => {
  it('reads the account the token belongs to', async () => {
    const result = await verifyGitHubToken(token);
    expect(result).toEqual({
      ok: true,
      user: {
        avatarUrl: 'https://a/b.png',
        externalUserId: '4242',
        login: 'octocat',
        scopes: ['repo', 'read:user'],
        tokenExpiresAt: undefined,
      },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/user',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
        method: 'GET',
      }),
    );
  });

  it('treats 401 and 403 as a token GitHub refused', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Bad credentials' }, { status: 401 }));
    await expect(verifyGitHubToken(token)).resolves.toEqual({ ok: false, reason: 'invalid' });

    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Forbidden' }, { status: 403 }));
    await expect(verifyGitHubToken(token)).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('separates an unreachable GitHub from a refused token', async () => {
    // A transport failure must not read as "your token is wrong": retrying the
    // same value is the right move for one and pointless for the other.
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(verifyGitHubToken(token)).resolves.toEqual({ ok: false, reason: 'network' });

    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 500 }));
    await expect(verifyGitHubToken(token)).resolves.toEqual({ ok: false, reason: 'network' });
  });

  it('never reports a login when GitHub returns no account', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'nope' }));
    await expect(verifyGitHubToken(token)).resolves.toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('GitHubPatService', () => {
  it('stores the token encrypted and never returns it', async () => {
    const status = await service.connect(token);

    expect(status).toMatchObject({ connected: true, login: 'octocat' });
    expect(JSON.stringify(status)).not.toContain(token);

    const [stored] = await db.select().from(scmIdentities).where(eq(scmIdentities.userId, userId));
    expect(stored.credentials).not.toContain(token);
    expect(stored.metadata).toMatchObject({ tokenSource: 'pat', scopes: ['repo', 'read:user'] });

    await expect(service.token()).resolves.toBe(token);
  });

  it('reports no connection before one exists, and after disconnecting', async () => {
    await expect(service.status()).resolves.toEqual({
      connected: false,
      login: null,
      updatedAt: null,
    });

    await service.connect(token);
    await service.disconnect();

    await expect(service.status()).resolves.toEqual({
      connected: false,
      login: null,
      updatedAt: null,
    });
    await expect(service.token()).resolves.toBeNull();
  });

  it('refuses a token GitHub rejects without touching the stored one', async () => {
    await service.connect(token);
    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 401 }));

    await expect(service.connect('fake-pat-wrongtoken0123456789abcdefghijklm')).rejects.toThrow(
      PatConnectError,
    );
    await expect(service.token()).resolves.toBe(token);
  });

  it('does not present an App token as a PAT connection', async () => {
    // The install callback writes the same row without `tokenSource`; calling
    // that a PAT would promise a durable token where an expiring one is stored.
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    await ScmIdentityModel.upsert(
      db,
      {
        credentials: { accessToken: 'ghu_app_token' },
        externalLogin: 'appuser',
        externalUserId: '99',
        metadata: {},
        provider: 'github',
        userId,
      },
      gateKeeper,
    );

    await expect(service.status()).resolves.toEqual({
      connected: false,
      login: null,
      updatedAt: null,
    });
    await expect(service.token()).resolves.toBeNull();
  });

  it('keeps one GitHub account to one LobeHub user', async () => {
    await service.connect(token);

    await expect(other.connect(token)).rejects.toMatchObject({ reason: 'identityTaken' });
    await expect(other.token()).resolves.toBeNull();
  });

  it('replaces the token when the same account reconnects', async () => {
    await service.connect(token);
    const refreshed = 'fake-pat-refreshedtoken0123456789abcd';

    await service.connect(refreshed);

    await expect(service.token()).resolves.toBe(refreshed);
  });
});

describe('resolveGitHubPatToken', () => {
  it('returns null rather than throwing when there is nothing stored', async () => {
    await expect(resolveGitHubPatToken({ db, userId })).resolves.toBeNull();
  });

  it('returns null when the stored value cannot be decrypted', async () => {
    await service.connect(token);
    // A rotated KEY_VAULTS_SECRET is the realistic cause; the clone paths must
    // behave like "no token", not fail the build.
    vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 7).toString('base64'));

    await expect(resolveGitHubPatToken({ db, userId })).resolves.toBeNull();
  });
});

describe('resolveGitHubPatConnection', () => {
  it('pairs the login with the token, so a list can say whose it is', async () => {
    await expect(resolveGitHubPatConnection({ db, userId })).resolves.toBeNull();

    await service.connect(token);

    await expect(resolveGitHubPatConnection({ db, userId })).resolves.toEqual({
      login: 'octocat',
      token,
    });
  });

  it('is null for an App identity, which is not this service to hand out', async () => {
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    await ScmIdentityModel.upsert(
      db,
      {
        credentials: { accessToken: 'ghu_app_token' },
        externalLogin: 'appuser',
        externalUserId: '99',
        metadata: {},
        provider: 'github',
        userId,
      },
      gateKeeper,
    );

    await expect(resolveGitHubPatConnection({ db, userId })).resolves.toBeNull();
  });
});

describe('listGitHubPatRepositories', () => {
  /** One page of `/user/repos`, shaped like GitHub's own JSON. */
  const repoPage = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      const number = start + index;
      return {
        default_branch: 'canary',
        description: number % 2 === 0 ? `repo ${number}` : null,
        full_name: `octocat/repo-${number}`,
        html_url: `https://github.com/octocat/repo-${number}`,
        owner: { avatar_url: 'https://avatars.githubusercontent.com/u/1' },
        private: number % 3 === 0,
        pushed_at: `2026-11-${String((number % 28) + 1).padStart(2, '0')}T00:00:00Z`,
      };
    });

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('maps every field a picker shows', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(0, 1)));

    const result = await listGitHubPatRepositories(token);

    expect(result).toEqual({
      repositories: [
        {
          defaultBranch: 'canary',
          description: 'repo 0',
          fullName: 'octocat/repo-0',
          htmlUrl: 'https://github.com/octocat/repo-0',
          ownerAvatarUrl: 'https://avatars.githubusercontent.com/u/1',
          private: true,
          pushedAt: '2026-11-01T00:00:00Z',
        },
      ],
      truncated: false,
    });
  });

  it('asks for what the token can clone, newest push first, with the headers GitHub expects', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(0, 1)));

    await listGitHubPatRepositories(token);

    const [url, init] = fetchMock.mock.calls[0];
    const params = new URL(url).searchParams;
    expect(url.startsWith('https://api.github.com/user/repos?')).toBe(true);
    expect(params.get('affiliation')).toBe('owner,collaborator,organization_member');
    expect(params.get('direction')).toBe('desc');
    expect(params.get('per_page')).toBe('100');
    expect(params.get('sort')).toBe('pushed');
    expect(init).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({
          'Accept': 'application/vnd.github+json',
          'Authorization': `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        }),
        method: 'GET',
      }),
    );
  });

  it('walks pages until the limit and says when it stopped short', async () => {
    // 250 repositories, 100 per page: the third page is the one that reaches
    // the ceiling, and the fourth is what proves there is more.
    fetchMock
      .mockResolvedValueOnce(jsonResponse(repoPage(0, 100)))
      .mockResolvedValueOnce(jsonResponse(repoPage(100, 100)))
      .mockResolvedValueOnce(jsonResponse(repoPage(200, 100)))
      .mockResolvedValueOnce(jsonResponse(repoPage(300, 100)));

    const result = await listGitHubPatRepositories(token, { limit: 250 });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result?.repositories).toHaveLength(250);
    expect(result?.truncated).toBe(true);
    expect(result?.repositories.at(-1)?.fullName).toBe('octocat/repo-249');
  });

  it('stops at a short page instead of asking for one that cannot exist', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(0, 100)));
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(100, 20)));

    const result = await listGitHubPatRepositories(token);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result?.repositories).toHaveLength(120);
    expect(result?.truncated).toBe(false);
  });

  it('says nothing was truncated when the last page lands exactly on the limit', async () => {
    // Exactly `limit` on a full page: the walk stops because the ceiling is
    // reached, and there is no evidence of a page beyond it, so `truncated`
    // must stay false. Only reading one repository past `limit` proves more.
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(0, 100)));
    fetchMock.mockResolvedValueOnce(jsonResponse(repoPage(100, 50)));

    const result = await listGitHubPatRepositories(token, { limit: 150 });

    expect(result?.repositories).toHaveLength(150);
    expect(result?.truncated).toBe(false);
  });

  it('reports a success with no repositories as an empty list, not a failure', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));

    const result = await listGitHubPatRepositories(token);

    expect(result).toEqual({ repositories: [], truncated: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers null on a refused token, a server error and an unreachable GitHub', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Bad credentials' }, { status: 401 }));
    await expect(listGitHubPatRepositories(token)).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Forbidden' }, { status: 403 }));
    await expect(listGitHubPatRepositories(token)).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 500 }));
    await expect(listGitHubPatRepositories(token)).resolves.toBeNull();

    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(listGitHubPatRepositories(token)).resolves.toBeNull();
  });

  it('answers null when GitHub returns something other than a repository list', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'nope' }));

    await expect(listGitHubPatRepositories(token)).resolves.toBeNull();
  });

  it('never puts the token in what it logs', async () => {
    // debug() is silent unless DEBUG is set; the risk is a log line built from
    // the failure, so the assertion is on what it was handed.
    const logged: string[] = [];
    const record = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };

    vi.doMock('debug', () => ({ default: () => record }));
    vi.resetModules();

    const { listGitHubPatRepositories: withLogging } = await import('../pat');
    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 403 }));

    await expect(withLogging(token)).resolves.toBeNull();
    expect(logged.join('\n')).not.toContain(token);

    vi.doUnmock('debug');
    vi.resetModules();
  });
});

describe('listGitHubPatRepositoryBranches', () => {
  /** One page of `/repos/{owner}/{repo}/branches`, shaped like GitHub's JSON. */
  const branchPage = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      commit: { sha: `sha-${start + index}` },
      name: `branch-${start + index}`,
    }));

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('reads the branch names of the repository the token can see', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(branchPage(0, 2)));

    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'octocat/atlas' }),
    ).resolves.toEqual(['branch-0', 'branch-1']);

    const [url, init] = fetchMock.mock.calls[0];
    const params = new URL(url).searchParams;
    expect(url.startsWith('https://api.github.com/repos/octocat/atlas/branches?')).toBe(true);
    expect(params.get('page')).toBe('1');
    expect(params.get('per_page')).toBe('100');
    // Same authentication contract the repository listing uses: one PAT, one
    // set of headers, no second convention for the second endpoint.
    expect(init).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({
          'Accept': 'application/vnd.github+json',
          'Authorization': `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        }),
        method: 'GET',
      }),
    );
  });

  it('walks pages until the limit', async () => {
    // 150 branches at 100 per page: the second page completes the list.
    fetchMock
      .mockResolvedValueOnce(jsonResponse(branchPage(0, 100)))
      .mockResolvedValueOnce(jsonResponse(branchPage(100, 50)));

    const branches = await listGitHubPatRepositoryBranches(token, {
      limit: 1000,
      repoFullName: 'acme/app',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(branches).toHaveLength(150);
    expect(branches?.at(-1)).toBe('branch-149');
  });

  it('stops at a short page instead of asking for one that cannot exist', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(branchPage(0, 20)));

    const branches = await listGitHubPatRepositoryBranches(token, {
      limit: 1000,
      repoFullName: 'acme/app',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(branches).toHaveLength(20);
  });

  it('cuts the list at the limit', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(branchPage(0, 100)))
      .mockResolvedValueOnce(jsonResponse(branchPage(100, 100)));

    const branches = await listGitHubPatRepositoryBranches(token, {
      limit: 150,
      repoFullName: 'acme/app',
    });

    expect(branches).toHaveLength(150);
    expect(branches?.at(-1)).toBe('branch-149');
  });

  it('answers null for a repository the token cannot read, without throwing', async () => {
    // 404 covers both "no such repository" and "you cannot see it". The form
    // degrades to typing the branch, which is not a failure worth raising.
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Not Found' }, { status: 404 }));

    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'acme/secret' }),
    ).resolves.toBeNull();
  });

  it('answers null on a refused token, a server error and an unreachable GitHub', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Bad credentials' }, { status: 401 }));
    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'acme/app' }),
    ).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 500 }));
    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'acme/app' }),
    ).resolves.toBeNull();

    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'acme/app' }),
    ).resolves.toBeNull();
  });

  it('answers null when GitHub returns something other than a branch list', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'nope' }));

    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'acme/app' }),
    ).resolves.toBeNull();
  });

  it('answers null without a request when the repository has no owner segment', async () => {
    await expect(
      listGitHubPatRepositoryBranches(token, { limit: 1000, repoFullName: 'justaname' }),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('escapes the owner and repository segments into one path', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(branchPage(0, 1)));

    await listGitHubPatRepositoryBranches(token, {
      limit: 1000,
      repoFullName: 'acme space/odd name',
    });

    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('/repos/acme%20space/odd%20name/branches');
  });

  it('never puts the token in what it logs', async () => {
    const logged: string[] = [];
    const record = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };

    vi.doMock('debug', () => ({ default: () => record }));
    vi.resetModules();

    const { listGitHubPatRepositoryBranches: withLogging } = await import('../pat');
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Forbidden' }, { status: 403 }));

    await expect(withLogging(token, { limit: 1000, repoFullName: 'acme/app' })).resolves.toBeNull();
    expect(logged.join('\n')).not.toContain(token);
    expect(logged.join('\n')).toContain('403');

    vi.doUnmock('debug');
    vi.resetModules();
  });
});
