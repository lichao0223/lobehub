// @vitest-environment node
import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invalidateFeatureGates } from '@/business/server/adminConsole/featureGates';
import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { adminConsoleRouter } from './index';

/**
 * The two feature-gate procedures, driven the way the browser drives them.
 *
 * The business layer already proves the storage and resolution rules; this suite
 * proves the WIRE: the admin guard, the input schema (an unknown gate id or a
 * malformed timestamp is a field error, not a stored value), and the conflict
 * code the page matches on.
 */

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = {
  admin: 'user_gateadmin000000000000000001',
  excepted: 'user_gateexcepted00000000000001',
  member: 'user_gatemember0000000000000001',
};

const cleanup = async () => {
  invalidateFeatureGates();
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(inArray(users.id, Object.values(ids)));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    { email: 'gate-admin@tellhowsoft.com', id: ids.admin, role: 'admin', username: 'WIRE-ADMIN' },
    {
      email: 'gate-excepted@tellhowsoft.com',
      id: ids.excepted,
      role: 'user',
      username: 'WIRE-EXCEPTED',
    },
    { email: 'gate-member@tellhowsoft.com', id: ids.member, role: 'user', username: 'WIRE-MEMBER' },
  ]);
});

afterEach(cleanup);

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);
const admin = () => callerFor(ids.admin);

const closedCreateAgent = {
  gates: { createAgent: { enabled: false, excludeUserIds: [ids.excepted] } },
};

describe('getFeatureGatesConfig', () => {
  it('answers every gate open before anything is saved', async () => {
    await expect(admin().getFeatureGatesConfig()).resolves.toEqual({
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: true, excludeUserIds: [] },
      },
      updatedAt: null,
      updatedBy: null,
    });
  });

  it('round-trips a save and reports the writer by display name', async () => {
    const saved = await admin().updateFeatureGatesConfig(closedCreateAgent);

    expect(saved.gates.createAgent).toEqual({ enabled: false, excludeUserIds: [ids.excepted] });
    expect(saved.updatedBy).toBe('WIRE-ADMIN');
    await expect(admin().getFeatureGatesConfig()).resolves.toEqual(saved);
  });
});

describe('updateFeatureGatesConfig', () => {
  it('rejects a stale expectedUpdatedAt with CONFIG_CONFLICT', async () => {
    const first = await admin().updateFeatureGatesConfig(closedCreateAgent);

    await new Promise((resolve) => setTimeout(resolve, 5));

    await admin().updateFeatureGatesConfig({
      gates: { marketplace: { enabled: false, excludeUserIds: [] } },
    });

    await expect(
      admin().updateFeatureGatesConfig({
        expectedUpdatedAt: first.updatedAt!,
        gates: { createAgent: { enabled: true, excludeUserIds: [] } },
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'CONFIG_CONFLICT' });
  });

  it('accepts ssoAutoProvision and stores the full four-gate map', async () => {
    const saved = await admin().updateFeatureGatesConfig({
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        subscriptionAccounts: { enabled: false, excludeUserIds: [] },
        ssoAutoProvision: { enabled: false, excludeUserIds: [] },
      },
    });

    expect(saved.gates.subscriptionAccounts).toEqual({ enabled: false, excludeUserIds: [] });
    expect(saved.gates.ssoAutoProvision).toEqual({ enabled: false, excludeUserIds: [] });
    await expect(admin().getFeatureGatesConfig()).resolves.toEqual(saved);
  });

  it('rejects an unknown gate id at the wire schema', async () => {
    await expect(
      admin().updateFeatureGatesConfig({
        gates: { notAGate: { enabled: false, excludeUserIds: [] } },
      } as never),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('rejects a malformed expectedUpdatedAt at the wire schema', async () => {
    await expect(
      admin().updateFeatureGatesConfig({
        expectedUpdatedAt: 'yesterday',
        gates: { createAgent: { enabled: false, excludeUserIds: [] } },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('rejects a malformed user id in the exception list', async () => {
    await expect(
      admin().updateFeatureGatesConfig({
        gates: { createAgent: { enabled: false, excludeUserIds: ['not-an-id'] } },
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'INVALID_FEATURE_GATES_CONFIG',
    });
  });
});

describe('admin gate', () => {
  it('refuses a signed-out caller and a normal member', async () => {
    await expect(callerFor(undefined).getFeatureGatesConfig()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(callerFor(ids.member).getFeatureGatesConfig()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'ADMIN_REQUIRED',
    });
    await expect(
      callerFor(ids.member).updateFeatureGatesConfig(closedCreateAgent),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'ADMIN_REQUIRED' });

    // The rejected write must not have created the settings row.
    const rows = await serverDB
      .select()
      .from(adminConsoleSettings)
      .where(eq(adminConsoleSettings.id, 'singleton'));
    expect(rows).toHaveLength(0);
  });
});
