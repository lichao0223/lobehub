// @vitest-environment node
import { inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { adminConsoleRouter } from './index';

/**
 * `adminConsole.getUsersByIds` — resolves a gate's exception list (ids only) to
 * identities. The suite proves the wire: the admin guard, the input bound, and
 * that ids without an account are simply left out instead of failing the batch.
 */

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = {
  admin: 'user_gatebyidsadmin0000000000001',
  alice: 'user_gatebyidsalice0000000000001',
  bob: 'user_gatebyidsbob000000000000001',
  missing: 'user_gatebyidsgone00000000000001',
};

const cleanup = async () => {
  await serverDB.delete(users).where(inArray(users.id, Object.values(ids)));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    {
      email: 'byids-admin@tellhowsoft.com',
      fullName: 'ByIds Admin',
      id: ids.admin,
      role: 'admin',
      username: 'BYIDS-ADMIN',
    },
    {
      email: 'byids-alice@tellhowsoft.com',
      fullName: 'ByIds Alice',
      id: ids.alice,
      role: 'user',
      username: 'BYIDS-ALICE',
    },
    {
      email: 'byids-bob@tellhowsoft.com',
      fullName: 'ByIds Bob',
      id: ids.bob,
      role: 'user',
      username: 'BYIDS-BOB',
    },
  ]);
});

afterEach(cleanup);

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);

describe('adminConsole.getUsersByIds', () => {
  it('returns identities for an admin and leaves out ids whose account is gone', async () => {
    const rows = await callerFor(ids.admin).getUsersByIds({
      ids: [ids.alice, ids.missing, ids.bob],
    });

    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: 'byids-alice@tellhowsoft.com',
          fullName: 'ByIds Alice',
          userId: ids.alice,
          username: 'BYIDS-ALICE',
        }),
        expect.objectContaining({
          email: 'byids-bob@tellhowsoft.com',
          fullName: 'ByIds Bob',
          userId: ids.bob,
          username: 'BYIDS-BOB',
        }),
      ]),
    );
    // Identities carry exactly the fields the row renders — no role or status.
    expect(Object.keys(rows[0]).sort()).toEqual([
      'avatar',
      'email',
      'fullName',
      'userId',
      'username',
    ]);
  });

  it('answers an empty id list with an empty result', async () => {
    await expect(callerFor(ids.admin).getUsersByIds({ ids: [] })).resolves.toEqual([]);
  });

  it('refuses a signed-out caller and a normal member', async () => {
    await expect(callerFor(undefined).getUsersByIds({ ids: [ids.alice] })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(callerFor(ids.alice).getUsersByIds({ ids: [ids.alice] })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'ADMIN_REQUIRED',
    });
  });
});
