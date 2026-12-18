// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';

import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { ProxyAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel, ScmInstallationModel } from '@/database/models/scm';
import { scmIdentities, scmInstallations, users } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import type * as GitHubApp from '../github/app';
import type * as GitHubPat from '../github/pat';
import {
  listScopeGitHubRepositories,
  listScopeGitHubRepositoryBranches,
  ScmRepositoriesUnavailableError,
} from '../repositories';

const scmEnv = vi.hoisted(() => ({
  ENABLED_GITHUB_APP: true,
  GITHUB_APP_ID: '',
  GITHUB_APP_PRIVATE_KEY: '',
}));
const listBranches = vi.hoisted(() => vi.fn());
const listInstallationRepositories = vi.hoisted(() => vi.fn());
const listPatBranches = vi.hoisted(() => vi.fn());
const listPatRepositories = vi.hoisted(() => vi.fn());

vi.mock('@/envs/scm', () => ({ scmEnv }));
vi.mock('../github/app', () => ({
  listGitHubInstallationRepositoryBranches: listBranches,
  listGitHubInstallationRepositoryDetails: listInstallationRepositories,
}));
// Only the GitHub call is replaced: the token itself is read from the database
// by the real `resolveGitHubPatConnection` / `resolveGitHubPatToken`, so these
// tests cover the whole fallback rather than a stubbed decision to fall back.
vi.mock('../github/pat', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listGitHubPatRepositories: listPatRepositories,
  listGitHubPatRepositoryBranches: listPatBranches,
}));

const serverDB = await getTestDB();
const userId = 'scm-repositories-user';
const scope = { userId, workspaceId: null };

const install = (params: {
  accountLogin: string;
  installationId: string;
  repositories?: string[];
  repositorySelection?: 'all' | 'selected';
  suspended?: boolean;
}) =>
  ScmInstallationModel.bind(serverDB, {
    accountExternalId: `ext-${params.installationId}`,
    accountLogin: params.accountLogin,
    accountType: 'organization',
    installationId: params.installationId,
    provider: 'github',
    repositories: (params.repositories ?? []).map((fullName, index) => ({
      externalId: `${params.installationId}-${index}`,
      fullName,
    })),
    repositorySelection: params.repositorySelection ?? 'selected',
    suspendedAt: params.suspended ? new Date() : null,
    userId,
  });

/** A stored PAT, written the way the connector page writes it. */
const connectPat = async (token: string) => {
  const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
  await ScmIdentityModel.upsert(
    serverDB,
    {
      credentials: { accessToken: token },
      externalLogin: 'octocat',
      externalUserId: '4242',
      metadata: { tokenSource: 'pat' },
      provider: 'github',
      userId,
    },
    gateKeeper,
  );
};

const patToken = 'fake-pat-testonlytokenvalue0123456789abcdef';

const patRepo = (fullName: string, pushedAt: string | null) => ({
  defaultBranch: 'main',
  description: null,
  fullName,
  htmlUrl: `https://github.com/${fullName}`,
  ownerAvatarUrl: null,
  private: false,
  pushedAt,
});

const branchesOf = (repoFullName: string) =>
  listScopeGitHubRepositoryBranches(serverDB, scope, { limit: 1000, repoFullName });

beforeEach(async () => {
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  listBranches.mockReset();
  listBranches.mockResolvedValue(['main']);
  listPatBranches.mockReset();
  listInstallationRepositories.mockReset();
  listPatRepositories.mockReset();
  scmEnv.ENABLED_GITHUB_APP = true;
  await serverDB.insert(users).values({ id: userId }).onConflictDoNothing();
});

afterEach(async () => {
  await serverDB.delete(scmInstallations).where(eq(scmInstallations.userId, userId));
  await serverDB.delete(scmIdentities).where(eq(scmIdentities.userId, userId));
  await serverDB.delete(users).where(eq(users.id, userId));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resolveGitProxy.mockReset();
});

describe('listScopeGitHubRepositoryBranches', () => {
  it('reads through the installation that was granted the repository', async () => {
    await install({ accountLogin: 'acme', installationId: '11', repositories: ['acme/other'] });
    await install({ accountLogin: 'acme', installationId: '12', repositories: ['acme/app'] });

    expect(await branchesOf('acme/app')).toEqual(['main']);
    expect(listBranches).toHaveBeenCalledWith({
      installationId: '12',
      limit: 1000,
      repoFullName: 'acme/app',
    });
  });

  it('matches an all-repositories installation by account', async () => {
    await install({ accountLogin: 'Acme', installationId: '21', repositorySelection: 'all' });

    expect(await branchesOf('acme/anything')).toEqual(['main']);
    expect(listBranches).toHaveBeenCalledWith(expect.objectContaining({ installationId: '21' }));
  });

  it('answers null when no live installation grants the repository', async () => {
    await install({ accountLogin: 'acme', installationId: '31', repositories: ['acme/other'] });
    await install({
      accountLogin: 'acme',
      installationId: '32',
      repositories: ['acme/app'],
      suspended: true,
    });

    expect(await branchesOf('acme/app')).toBeNull();
    expect(listBranches).not.toHaveBeenCalled();
  });

  it('answers null without reading anything when the GitHub App is not configured', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await install({ accountLogin: 'acme', installationId: '41', repositorySelection: 'all' });

    expect(await branchesOf('acme/app')).toBeNull();
    expect(listBranches).not.toHaveBeenCalled();
  });

  // The regression behind T-337: a deployment with no GitHub App returned null
  // before looking at the token, so the environment form degraded to typing a
  // branch name even though the PAT could read the repository.
  it('reads branches through the Personal access token when the App is not configured', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await connectPat(patToken);
    listPatBranches.mockResolvedValue(['canary', 'main']);

    expect(await branchesOf('acme/app')).toEqual(['canary', 'main']);
    expect(listPatBranches).toHaveBeenCalledWith(patToken, {
      limit: 1000,
      repoFullName: 'acme/app',
    });
    expect(listBranches).not.toHaveBeenCalled();
  });

  it('falls back to the token for a repository no installation grants', async () => {
    // An App that is installed but was not granted this repository: the token
    // is what can read it, and the picker should offer its branches.
    await install({ accountLogin: 'acme', installationId: '71', repositories: ['acme/other'] });
    await connectPat(patToken);
    listPatBranches.mockResolvedValue(['main']);

    expect(await branchesOf('acme/app')).toEqual(['main']);
    expect(listPatBranches).toHaveBeenCalledWith(patToken, {
      limit: 1000,
      repoFullName: 'acme/app',
    });
    expect(listBranches).not.toHaveBeenCalled();
  });

  // Precedence has to match `resolveScmCloneCredential`: the installation is
  // the narrower grant, and the build from this pick clones through it.
  it('prefers the installation over the token when both could read the repository', async () => {
    await install({ accountLogin: 'acme', installationId: '81', repositorySelection: 'all' });
    await connectPat(patToken);
    listPatBranches.mockResolvedValue(['from-pat']);

    expect(await branchesOf('acme/app')).toEqual(['main']);
    expect(listBranches).toHaveBeenCalledWith({
      installationId: '81',
      limit: 1000,
      repoFullName: 'acme/app',
    });
    expect(listPatBranches).not.toHaveBeenCalled();
  });

  it('answers null without any request when there is neither an App nor a token', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;

    expect(await branchesOf('acme/app')).toBeNull();
    expect(listBranches).not.toHaveBeenCalled();
    expect(listPatBranches).not.toHaveBeenCalled();
  });

  // 404 is GitHub's answer both for a repository that does not exist and for
  // one this token cannot see. Neither is a thrown error: the form keeps
  // working by letting the branch be typed.
  it('answers null rather than throwing when the token cannot read the repository', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await connectPat(patToken);
    listPatBranches.mockResolvedValue(null);

    expect(await branchesOf('acme/missing')).toBeNull();
    expect(listPatBranches).toHaveBeenCalledTimes(1);
  });
});

describe('listScopeGitHubRepositories', () => {
  it('lists what the installations can read, newest push first, skipping suspended ones', async () => {
    await install({ accountLogin: 'acme', installationId: '51', repositorySelection: 'all' });
    await install({
      accountLogin: 'acme',
      installationId: '52',
      repositorySelection: 'all',
      suspended: true,
    });
    listInstallationRepositories.mockResolvedValue({
      repositories: [
        patRepo('acme/old', '2026-01-01T00:00:00Z'),
        patRepo('acme/new', '2026-06-01T00:00:00Z'),
      ],
      truncated: false,
    });

    const result = await listScopeGitHubRepositories(serverDB, scope);

    expect(listInstallationRepositories).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      configured: true,
      installations: 1,
      login: null,
      source: 'app',
      truncated: false,
    });
    expect(result.repositories.map((item) => item.fullName)).toEqual(['acme/new', 'acme/old']);
    // The App path must not reach for a token at all.
    expect(listPatRepositories).not.toHaveBeenCalled();
  });

  // The regression behind T-336: a deployment with no GitHub App answered
  // `configured: false` before ever looking at the PAT, so the dialog claimed
  // GitHub was not configured even though the token could list repositories.
  it('falls back to the Personal access token when the deployment has no App', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await connectPat(patToken);
    listPatRepositories.mockResolvedValue({
      repositories: [
        patRepo('octocat/old', '2026-02-01T00:00:00Z'),
        patRepo('lobehub/lobe-ui', '2026-05-01T00:00:00Z'),
      ],
      truncated: false,
    });

    const result = await listScopeGitHubRepositories(serverDB, scope);

    expect(result).toMatchObject({
      configured: true,
      installations: 0,
      login: 'octocat',
      source: 'pat',
      truncated: false,
    });
    expect(result.repositories.map((item) => item.fullName)).toEqual([
      'lobehub/lobe-ui',
      'octocat/old',
    ]);
    expect(listPatRepositories).toHaveBeenCalledWith(patToken, { apiFetch: undefined });
    expect(listInstallationRepositories).not.toHaveBeenCalled();
  });

  it('falls back to the token when the App is enabled but nobody installed it', async () => {
    await connectPat(patToken);
    listPatRepositories.mockResolvedValue({
      repositories: [patRepo('octocat/app', null)],
      truncated: true,
    });

    const result = await listScopeGitHubRepositories(serverDB, scope);

    expect(result).toMatchObject({
      configured: true,
      installations: 0,
      login: 'octocat',
      source: 'pat',
      truncated: true,
    });
    expect(result.repositories).toHaveLength(1);
  });

  it('prefers the installations over a token when both exist', async () => {
    await install({ accountLogin: 'acme', installationId: '61', repositorySelection: 'all' });
    await connectPat(patToken);
    listInstallationRepositories.mockResolvedValue({
      repositories: [patRepo('acme/app', null)],
      truncated: false,
    });

    const result = await listScopeGitHubRepositories(serverDB, scope);

    expect(result).toMatchObject({ installations: 1, source: 'app' });
    expect(listPatRepositories).not.toHaveBeenCalled();
  });

  it('is unconfigured only when the deployment has neither an App nor a token', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;

    expect(await listScopeGitHubRepositories(serverDB, scope)).toEqual({
      configured: false,
      installations: 0,
      login: null,
      repositories: [],
      source: 'app',
      truncated: false,
    });
    expect(listPatRepositories).not.toHaveBeenCalled();
  });

  // An installed App that grants nothing is still a path the picker can resolve
  // by installing; only a deployment with no way to connect answers false.
  it('stays configured without an installation when the App could still be installed', async () => {
    expect(await listScopeGitHubRepositories(serverDB, scope)).toMatchObject({
      configured: true,
      installations: 0,
      source: 'app',
    });
    expect(listPatRepositories).not.toHaveBeenCalled();
  });

  it('raises a failure when the token call fails, instead of an empty list', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await connectPat(patToken);
    // `null` from the API layer means the call itself failed. Reporting that as
    // an empty list would tell the person their token sees no repositories,
    // when the real problem is a network error they can retry.
    listPatRepositories.mockResolvedValue(null);

    await expect(listScopeGitHubRepositories(serverDB, scope)).rejects.toBeInstanceOf(
      ScmRepositoriesUnavailableError,
    );
  });

  it('keeps a success with no repositories apart from a failure', async () => {
    scmEnv.ENABLED_GITHUB_APP = false;
    await connectPat(patToken);
    listPatRepositories.mockResolvedValue({ repositories: [], truncated: false });

    expect(await listScopeGitHubRepositories(serverDB, scope)).toMatchObject({
      configured: true,
      login: 'octocat',
      repositories: [],
      source: 'pat',
    });
  });
});

const resolveGitProxy = vi.hoisted(() => vi.fn());
vi.mock('@/business/server/adminConsole/networkProxy', () => ({ resolveGitProxy }));

describe('GitHub picker proxy', () => {
  it('routes PAT lists and branches through operation-local dispatchers', async () => {
    await connectPat(patToken);
    const pat = await vi.importActual<typeof GitHubPat>('../github/pat');
    listPatRepositories.mockImplementation(pat.listGitHubPatRepositories);
    listPatBranches.mockImplementation(pat.listGitHubPatRepositoryBranches);
    resolveGitProxy.mockResolvedValue({ proxyUrl: 'socks5h://localhost:1080' });
    const request = vi.fn(async (_url: string, _init: RequestInit & { dispatcher?: ProxyAgent }) =>
      Response.json([]),
    );
    vi.stubGlobal('fetch', request);
    await listScopeGitHubRepositories(serverDB, scope);
    await branchesOf('acme/app');
    expect(resolveGitProxy).toHaveBeenCalledWith(serverDB, { host: 'api.github.com' });
    expect(request).toHaveBeenCalledTimes(2);
    for (const [, init] of request.mock.calls) {
      expect(init.dispatcher).toBeInstanceOf(ProxyAgent);
      // `destroyed` exists on the runtime agent but is absent from undici's types.
      expect((init.dispatcher as unknown as { destroyed?: boolean })?.destroyed).toBe(true);
    }
    resolveGitProxy.mockResolvedValue(null);
    await branchesOf('acme/app');
    expect(request.mock.calls[2][1].dispatcher).toBeUndefined();
  });

  it('proxies App token minting and every page without replacing the direct client', async ({
    onTestFinished,
  }) => {
    await install({ accountLogin: 'acme', installationId: '42', repositories: ['acme/app'] });
    const app = await vi.importActual<typeof GitHubApp>('../github/app');
    const original = {
      GITHUB_APP_ID: scmEnv.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: scmEnv.GITHUB_APP_PRIVATE_KEY,
    };
    onTestFinished(() => {
      app.resetGitHubApp();
      Object.assign(scmEnv, original);
    });
    Object.assign(scmEnv, {
      GITHUB_APP_ID: '123',
      GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export(
        { format: 'pem', type: 'pkcs8' },
      ),
    });
    listInstallationRepositories.mockImplementation(app.listGitHubInstallationRepositoryDetails);
    listBranches.mockImplementation(app.listGitHubInstallationRepositoryBranches);
    resolveGitProxy.mockResolvedValue({ proxyUrl: 'http://localhost:8080' });
    const request = vi.fn(async (url: string, _init: RequestInit & { dispatcher?: ProxyAgent }) => {
      if (url.endsWith('/access_tokens'))
        return Response.json({
          token: 'test',
          expires_at: new Date(Date.now() + 3600000).toISOString(),
        });
      if (url.includes('/branches')) return Response.json([{ name: 'main' }]);
      const response = Response.json(
        { total_count: 0, repositories: [] },
        {
          headers: url.includes('page=2')
            ? {}
            : { link: '<https://api.github.com/installation/repositories?page=2>; rel="next"' },
        },
      );
      return Object.defineProperty(response, 'url', { value: url });
    });
    vi.stubGlobal('fetch', request);
    const direct = app.getGitHubApp();
    await listScopeGitHubRepositories(serverDB, scope);
    expect(await branchesOf('acme/app')).toEqual(['main']);
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/app/installations/42/access_tokens',
      '/installation/repositories',
      '/installation/repositories',
      '/app/installations/42/access_tokens',
      '/repos/acme/app/branches',
    ]);
    for (const [, init] of request.mock.calls) expect(init.dispatcher).toBeInstanceOf(ProxyAgent);
    expect(app.getGitHubApp()).toBe(direct);
  });
});
