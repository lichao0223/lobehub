// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel } from '@/database/models/scm';
import { scmIdentities, users } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import {
  GitHubPatService,
  PatConnectError,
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
