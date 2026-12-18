// @vitest-environment node
import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { adminConsoleRouter } from './index';

// Same pass-through as `users.delete.test.ts`: this suite asserts the router's
// own guards, not workspace membership.
vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const { authedProcedure } = await import('@/libs/trpc/lambda');
  const { trpc } = await import('@/libs/trpc/lambda/init');
  const passThrough = trpc.middleware(async (opts: any) => opts.next());

  return {
    ...actual,
    lobeWorkspaceAuth: passThrough,
    requireWorkspaceRoleWhenScoped: () => passThrough,
    wsCompatProcedure: authedProcedure,
  };
});

// The bulk delete path is the real `deleteUserAccount` (guards included); only
// the object-storage backend is stubbed, exactly like `userDeletion.test.ts`.
vi.mock('@/server/services/file', () => ({
  FileService: class {
    deleteFiles = vi.fn();
  },
}));

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = {
  admin: 'admin-bulk-admin',
  admin2: 'admin-bulk-admin-2',
  alice: 'admin-bulk-alice',
  bob: 'admin-bulk-bob',
};

const cleanup = async () => {
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(inArray(users.id, Object.values(ids)));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    { id: ids.admin, role: 'admin' },
    { id: ids.admin2, role: 'admin' },
    { id: ids.alice, role: 'user' },
    { id: ids.bob, role: 'user' },
  ]);
});

afterEach(cleanup);

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);
const admin = () => callerFor(ids.admin);

const isBanned = async (id: string) => {
  const [row] = await serverDB.select({ banned: users.banned }).from(users).where(eq(users.id, id));
  return row?.banned === true;
};

const exists = async (id: string) => {
  const rows = await serverDB.select({ id: users.id }).from(users).where(eq(users.id, id));
  return rows.length === 1;
};

describe('adminConsole.bulkBanUsers', () => {
  it('bans the normal users and skips the admins and the operator', async () => {
    const result = await admin().bulkBanUsers({
      reason: 'Policy violation',
      userIds: [ids.alice, ids.admin2, ids.admin, ids.bob],
    });

    expect(result.succeeded.sort()).toEqual([ids.alice, ids.bob].sort());
    expect(result.skipped).toEqual([
      { code: 'ADMIN_PROTECTED', userId: ids.admin2 },
      { code: 'SELF_LOCKOUT', userId: ids.admin },
    ]);

    // The protected rows are untouched, the allowed ones really are banned.
    expect(await isBanned(ids.admin)).toBe(false);
    expect(await isBanned(ids.admin2)).toBe(false);
    expect(await isBanned(ids.alice)).toBe(true);
    expect(await isBanned(ids.bob)).toBe(true);
  });

  it('answers an all-admin batch with an empty succeeded list', async () => {
    const result = await admin().bulkBanUsers({
      reason: 'Policy violation',
      userIds: [ids.admin2, ids.admin],
    });

    expect(result.succeeded).toEqual([]);
    expect(result.skipped).toEqual([
      { code: 'ADMIN_PROTECTED', userId: ids.admin2 },
      { code: 'SELF_LOCKOUT', userId: ids.admin },
    ]);
    expect(await isBanned(ids.admin2)).toBe(false);
  });

  it('reports an unknown id as NOT_FOUND instead of failing the batch', async () => {
    const result = await admin().bulkBanUsers({
      reason: 'Policy violation',
      userIds: ['admin-bulk-missing', ids.alice],
    });

    expect(result.succeeded).toEqual([ids.alice]);
    expect(result.skipped).toEqual([{ code: 'NOT_FOUND', userId: 'admin-bulk-missing' }]);
  });

  it('rejects an empty reason and an over-limit batch', async () => {
    await expect(
      admin().bulkBanUsers({ reason: '   ', userIds: [ids.alice] }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await expect(
      admin().bulkBanUsers({
        reason: 'Policy violation',
        userIds: Array.from({ length: 101 }, (_, index) => `bulk-${index}`),
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    expect(await isBanned(ids.alice)).toBe(false);
  });
});

describe('adminConsole.bulkUnbanUsers', () => {
  it('unbans a banned account and clears the ban reason and expiry', async () => {
    await admin().bulkBanUsers({
      expiresAt: new Date('2099-01-01'),
      reason: 'Policy',
      userIds: [ids.alice],
    });
    expect(await isBanned(ids.alice)).toBe(true);

    const result = await admin().bulkUnbanUsers({ userIds: [ids.alice] });

    expect(result.succeeded).toEqual([ids.alice]);
    expect(result.skipped).toEqual([]);

    const [row] = await serverDB
      .select({ banExpires: users.banExpires, banReason: users.banReason, banned: users.banned })
      .from(users)
      .where(eq(users.id, ids.alice));

    expect(row).toEqual({ banExpires: null, banReason: null, banned: false });
  });
});

describe('adminConsole.bulkDeleteUsers', () => {
  it('deletes the normal users and skips the admins and the operator', async () => {
    const result = await admin().bulkDeleteUsers({
      userIds: [ids.alice, ids.admin2, ids.admin, ids.bob],
    });

    expect(result.succeeded.sort()).toEqual([ids.alice, ids.bob].sort());
    expect(result.skipped).toEqual([
      { code: 'ADMIN_PROTECTED', userId: ids.admin2 },
      { code: 'SELF_LOCKOUT', userId: ids.admin },
    ]);

    expect(await exists(ids.admin)).toBe(true);
    expect(await exists(ids.admin2)).toBe(true);
    expect(await exists(ids.alice)).toBe(false);
    expect(await exists(ids.bob)).toBe(false);
  });

  it('rejects a batch over the page ceiling before touching anything', async () => {
    await expect(
      admin().bulkDeleteUsers({
        userIds: Array.from({ length: 101 }, (_, index) => `bulk-${index}`),
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    expect(await exists(ids.alice)).toBe(true);
  });
});
