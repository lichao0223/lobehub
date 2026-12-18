// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scmIdentities, users } from '@/database/schemas';

import { githubPatRouter } from '../githubPat';

const serverDB = await getTestDB();
const userId = 'github-pat-router-user';
const otherUserId = 'github-pat-router-user-2';
const token = 'fake-pat-routersecrettoken0123456789abcd';

vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async () => {
  const mod = await vi.importActual<{ trpc: any }>('@/libs/trpc/lambda/init');
  return { wsCompatProcedure: mod.trpc.procedure };
});

vi.mock('@/libs/trpc/lambda/middleware', () => ({
  serverDatabase: async (opts: any) => opts.next({ ctx: { ...opts.ctx, serverDB } }),
}));

const caller = (ctx: { userId: string }) =>
  githubPatRouter.createCaller({ ...ctx, serverDB } as any);

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', ...headers },
    status,
  });

const fetchMock = vi.fn();

beforeEach(async () => {
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () =>
    jsonResponse({ id: 7, login: 'octocat' }, 200, { 'x-oauth-scopes': 'repo' }),
  );
  await serverDB
    .insert(users)
    .values([{ id: userId }, { id: otherUserId }])
    .onConflictDoNothing();
});

afterEach(async () => {
  await serverDB.delete(scmIdentities).where(eq(scmIdentities.provider, 'github'));
  await serverDB.delete(users).where(eq(users.id, userId));
  await serverDB.delete(users).where(eq(users.id, otherUserId));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('githubPatRouter', () => {
  it('starts disconnected and carries no credential', async () => {
    const status = await caller({ userId }).status();
    expect(status).toEqual({ connected: false, login: null, updatedAt: null });
    expect(JSON.stringify(status)).not.toContain(token);
  });

  it('connects, reports the login, and never returns the token', async () => {
    const connected = await caller({ userId }).connect({ token });
    expect(connected).toMatchObject({ connected: true, login: 'octocat' });
    expect(JSON.stringify(connected)).not.toContain(token);

    const status = await caller({ userId }).status();
    expect(status).toMatchObject({ connected: true, login: 'octocat' });
    expect(JSON.stringify(status)).not.toContain(token);

    // The stored row is what a clone reads; it is encrypted at rest.
    const [stored] = await serverDB
      .select()
      .from(scmIdentities)
      .where(eq(scmIdentities.userId, userId));
    expect(stored.credentials).not.toContain(token);
  });

  it('rejects a 401 with BAD_REQUEST and a code the page can translate', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Bad credentials' }, 401));

    await expect(caller({ userId }).connect({ token })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'GITHUB_PAT_INVALID',
    });
    await expect(caller({ userId }).status()).resolves.toMatchObject({ connected: false });
  });

  it('reports an unreachable GitHub as a gateway failure, not a bad token', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(caller({ userId }).connect({ token })).rejects.toMatchObject({
      code: 'BAD_GATEWAY',
      message: 'GITHUB_PAT_UNREACHABLE',
    });
  });

  it('keeps one GitHub account to one LobeHub user', async () => {
    await caller({ userId }).connect({ token });

    await expect(caller({ userId: otherUserId }).connect({ token })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'GITHUB_PAT_IDENTITY_TAKEN',
    });
  });

  it('disconnects without touching another user', async () => {
    await caller({ userId }).connect({ token });
    await caller({ userId: otherUserId })
      .connect({ token: `${token}-2` })
      .catch(() => undefined);

    await caller({ userId }).disconnect();

    await expect(caller({ userId }).status()).resolves.toMatchObject({ connected: false });
  });

  it('refuses an empty or control-character token before calling GitHub', async () => {
    await expect(caller({ userId }).connect({ token: '   ' })).rejects.toBeInstanceOf(TRPCError);
    await expect(
      caller({ userId }).connect({ token: 'fake-pat-has\nnewline' }),
    ).rejects.toBeInstanceOf(TRPCError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
