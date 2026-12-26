// @vitest-environment node
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import {
  assertFeatureGatesConfig,
  invalidateFeatureGates,
  isFeatureGateEnabledForUser,
  isSsoAutoProvisionEnabled,
  normalizeFeatureGatesConfig,
  readAdminFeatureGatesConfig,
  resolveFeatureGatesConfig,
  resolveFeatureGatesForUser,
  updateAdminFeatureGatesConfig,
} from './featureGates';

/**
 * CUST-030 feature gates: storage, validation and per-user resolution.
 *
 * The suite is written against a real database (PGlite / server DB) rather than
 * a mock, because the two properties that matter are storage properties:
 *
 * - a row that was never written, or was hand-edited into nonsense, must answer
 *   "every gate open" — an upgrade may never hide an entry point;
 * - the per-user answer must carry the caller's own exception state and nothing
 *   else — the ids of excepted accounts are an administrator-only fact.
 *
 * `users.id` is `text` and this deployment mints `user_` + 27 nanoid chars, so
 * the fixtures use that shape. A UUID-shaped id is accepted too (see
 * `USER_ID_PATTERNS`), and both are covered.
 */

const serverDB: LobeChatDatabase = await getTestDB();

const ids = {
  admin: 'user_admin0000000000000000000001',
  excepted: 'user_excepted0000000000000000001',
  member: 'user_member000000000000000000001',
  other: 'user_other0000000000000000000001',
};

const cleanup = async () => {
  invalidateFeatureGates();
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(eq(users.id, ids.admin));
  await serverDB.delete(users).where(eq(users.id, ids.excepted));
  await serverDB.delete(users).where(eq(users.id, ids.member));
  await serverDB.delete(users).where(eq(users.id, ids.other));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    { email: 'gate-admin@tellhowsoft.com', id: ids.admin, role: 'admin', username: 'GATE-ADMIN' },
    {
      email: 'gate-excepted@tellhowsoft.com',
      id: ids.excepted,
      role: 'user',
      username: 'GATE-EXCEPTED',
    },
    { email: 'gate-member@tellhowsoft.com', id: ids.member, role: 'user', username: 'GATE-MEMBER' },
    { email: 'gate-other@tellhowsoft.com', id: ids.other, role: 'user', username: 'GATE-OTHER' },
  ]);
});

afterEach(cleanup);

const readStoredGates = async () => {
  const [row] = await serverDB
    .select()
    .from(adminConsoleSettings)
    .where(eq(adminConsoleSettings.id, 'singleton'));

  return row?.config.featureGates;
};

describe('normalizeFeatureGatesConfig', () => {
  it('answers every gate open when the row was never written', () => {
    // Zero-change install: nothing is hidden until an administrator says so.
    expect(normalizeFeatureGatesConfig(undefined)).toEqual({
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: true, excludeUserIds: [] },
      },
    });
  });

  it.each([null, 0, '', 'text', [], true])('answers every gate open for %p', (raw) => {
    const { gates } = normalizeFeatureGatesConfig(raw);

    expect(gates.createAgent).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates.subscriptionAccounts).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates.ssoAutoProvision).toEqual({ enabled: true, excludeUserIds: [] });
  });

  it('repairs a hand-edited row instead of throwing', () => {
    const { gates } = normalizeFeatureGatesConfig({
      gates: {
        // `enabled` is not a boolean: the gate stays open rather than hidden.
        createAgent: { enabled: 'yes', excludeUserIds: [ids.member, ids.member, '', 42] },
        // A gate this build no longer knows is an orphan and disappears.
        removedUpstreamGate: { enabled: false, excludeUserIds: [ids.other] },
        // Not an object at all: the gate falls back to open.
        marketplace: 'closed',
      },
    });

    expect(gates.createAgent).toEqual({ enabled: true, excludeUserIds: [ids.member] });
    expect(gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates).not.toHaveProperty('removedUpstreamGate');
  });

  it('reads a legacy row saved before ssoAutoProvision existed as open', () => {
    const { gates } = normalizeFeatureGatesConfig({
      gates: {
        createAgent: { enabled: false, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
      },
    });

    expect(gates.createAgent).toEqual({ enabled: false, excludeUserIds: [] });
    expect(gates.subscriptionAccounts).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates.ssoAutoProvision).toEqual({ enabled: true, excludeUserIds: [] });
  });

  it('keeps a closed gate closed and its exception list intact', () => {
    const { gates } = normalizeFeatureGatesConfig({
      gates: { createAgent: { enabled: false, excludeUserIds: [ids.excepted] } },
    });

    expect(gates.createAgent).toEqual({ enabled: false, excludeUserIds: [ids.excepted] });
  });
});

describe('assertFeatureGatesConfig', () => {
  const closed = (excludeUserIds: unknown[] = []) => ({
    gates: { createAgent: { enabled: false, excludeUserIds } },
  });

  it('accepts a valid map and de-duplicates the exception list', () => {
    const result = assertFeatureGatesConfig(closed([ids.member, ids.member, ids.other]) as never);

    expect(result.gates.createAgent).toEqual({
      enabled: false,
      excludeUserIds: [ids.member, ids.other],
    });
  });

  it('accepts a UUID-shaped user id as well as the nanoid form', () => {
    const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

    expect(() => assertFeatureGatesConfig(closed([uuid]) as never)).not.toThrow();
  });

  it('writes a gate the caller omitted back as open', () => {
    // The whole map is replaced, so an omitted gate must not stay closed from
    // an earlier save the page no longer renders.
    const result = assertFeatureGatesConfig(closed() as never);

    expect(result.gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
  });

  it.each([
    ['an unknown gate id', { gates: { nope: { enabled: false, excludeUserIds: [] } } }],
    ['a non-boolean enabled', { gates: { createAgent: { enabled: 'no', excludeUserIds: [] } } }],
    ['a missing enabled', { gates: { createAgent: { excludeUserIds: [] } } }],
    ['a non-array list', { gates: { createAgent: { enabled: false, excludeUserIds: 'user_1' } } }],
    ['a non-string id', { gates: { createAgent: { enabled: false, excludeUserIds: [42] } } }],
    ['an empty id', { gates: { createAgent: { enabled: false, excludeUserIds: [''] } } }],
    [
      'a malformed id',
      { gates: { createAgent: { enabled: false, excludeUserIds: ['not-an-id'] } } },
    ],
    ['a null gate', { gates: { createAgent: null } }],
    ['a null map', { gates: null }],
  ])('rejects %s with INVALID_FEATURE_GATES_CONFIG', (_name, input) => {
    expect(() => assertFeatureGatesConfig(input as never)).toThrowError(
      expect.objectContaining({ code: 'BAD_REQUEST', message: 'INVALID_FEATURE_GATES_CONFIG' }),
    );
  });

  it('rejects an exception list over the cap', () => {
    const tooMany = Array.from({ length: 501 }, (_, index) => `user_${index}`);

    expect(() => assertFeatureGatesConfig(closed(tooMany) as never)).toThrowError(
      expect.objectContaining({ code: 'BAD_REQUEST', message: 'INVALID_FEATURE_GATES_CONFIG' }),
    );
  });
});

describe('readAdminFeatureGatesConfig', () => {
  it('answers every gate open before the row is ever written', async () => {
    const result = await readAdminFeatureGatesConfig(serverDB);

    expect(result.gates).toEqual({
      createAgent: { enabled: true, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
      subscriptionAccounts: { enabled: true, excludeUserIds: [] },
      ssoAutoProvision: { enabled: true, excludeUserIds: [] },
    });
    expect(result.updatedAt).toBeNull();
    expect(result.updatedBy).toBeNull();
  });

  it('resolves the writer to a display name, never the raw id', async () => {
    await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );

    const result = await readAdminFeatureGatesConfig(serverDB);

    expect(result.updatedBy).toBe('GATE-ADMIN');
    expect(result.updatedAt).toBeTruthy();
  });

  it('normalizes a hand-edited row instead of failing the page', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: {
        featureGates: {
          gates: { createAgent: { enabled: 'nonsense', excludeUserIds: 'nope' } },
        } as never,
      },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    await expect(readAdminFeatureGatesConfig(serverDB)).resolves.toMatchObject({
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: true, excludeUserIds: [] },
      },
    });
  });
});

describe('updateAdminFeatureGatesConfig', () => {
  it('stores the gate map and reads it back', async () => {
    const saved = await updateAdminFeatureGatesConfig(
      serverDB,
      {
        gates: {
          createAgent: { enabled: false, excludeUserIds: [ids.excepted] },
          marketplace: { enabled: true, excludeUserIds: [] },
          subscriptionAccounts: { enabled: true, excludeUserIds: [] },
          ssoAutoProvision: { enabled: false, excludeUserIds: [] },
        },
      },
      ids.admin,
    );

    expect(saved.gates.createAgent).toEqual({ enabled: false, excludeUserIds: [ids.excepted] });
    expect(saved.gates.ssoAutoProvision).toEqual({ enabled: false, excludeUserIds: [] });
    await expect(readAdminFeatureGatesConfig(serverDB)).resolves.toEqual(saved);
    // The stored slice is the gate map itself; the view adds the row version.
    await expect(readStoredGates()).resolves.toEqual({ gates: saved.gates });
  });

  it('rejects a stale expectedUpdatedAt with CONFIG_CONFLICT and keeps the newer row', async () => {
    const first = await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );
    expect(first.updatedAt).toBeTruthy();

    await new Promise((resolve) => setTimeout(resolve, 5));

    const second = await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { marketplace: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );
    expect(second.updatedAt).not.toBe(first.updatedAt);

    await expect(
      updateAdminFeatureGatesConfig(
        serverDB,
        {
          expectedUpdatedAt: first.updatedAt!,
          gates: { createAgent: { enabled: true, excludeUserIds: [] } },
        },
        ids.admin,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'CONFIG_CONFLICT' });

    // The failed write must not have overwritten the newer row.
    const read = await readAdminFeatureGatesConfig(serverDB);
    expect(read.gates.marketplace?.enabled).toBe(false);
    expect(read.updatedAt).toBe(second.updatedAt);
  });

  it('treats an expected version on a missing row as a conflict', async () => {
    await expect(
      updateAdminFeatureGatesConfig(
        serverDB,
        {
          expectedUpdatedAt: new Date().toISOString(),
          gates: { createAgent: { enabled: false, excludeUserIds: [] } },
        },
        ids.admin,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'CONFIG_CONFLICT' });
  });

  it('leaves config.ai and config.labs untouched', async () => {
    const ai = { apiKey: null, baseURL: 'https://llm.internal/v1', enabled: true, models: [] };
    const labs = { flags: { enableGroupChat: true }, mode: 'admin' as const };

    await serverDB.insert(adminConsoleSettings).values({
      config: { ai, labs },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );

    const [row] = await serverDB
      .select()
      .from(adminConsoleSettings)
      .where(eq(adminConsoleSettings.id, 'singleton'));

    expect(row?.config.ai).toEqual(ai);
    expect(row?.config.labs).toEqual(labs);
    expect(row?.config.featureGates?.gates.createAgent).toEqual({
      enabled: false,
      excludeUserIds: [],
    });
  });
});

describe('resolveFeatureGatesForUser', () => {
  it('answers every gate open, and nobody excepted, before the row is written', async () => {
    await expect(resolveFeatureGatesForUser(serverDB, ids.member)).resolves.toEqual({
      createAgent: { enabled: true, excepted: false },
      marketplace: { enabled: true, excepted: false },
      subscriptionAccounts: { enabled: true, excepted: false },
      ssoAutoProvision: { enabled: true, excepted: false },
    });
  });

  it('never returns the exception list — only this user’s own exception state', async () => {
    await updateAdminFeatureGatesConfig(
      serverDB,
      {
        gates: {
          createAgent: { enabled: false, excludeUserIds: [ids.excepted, ids.other] },
        },
      },
      ids.admin,
    );

    const resolved = await resolveFeatureGatesForUser(serverDB, ids.member);

    // The contract is the key set: a gate id maps to `{ enabled, excepted }` and
    // nothing else. Returning the ids would leak every excepted account to every
    // user the payload is rendered for.
    expect(Object.keys(resolved).sort()).toEqual([
      'createAgent',
      'marketplace',
      'ssoAutoProvision',
      'subscriptionAccounts',
    ]);
    expect(Object.keys(resolved.createAgent).sort()).toEqual(['enabled', 'excepted']);
    expect(JSON.stringify(resolved)).not.toContain(ids.excepted);
    expect(JSON.stringify(resolved)).not.toContain(ids.other);
    expect(resolved.createAgent).toEqual({ enabled: false, excepted: false });
  });

  it('marks the excepted user without exposing anyone else', async () => {
    await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [ids.excepted, ids.other] } } },
      ids.admin,
    );

    const resolved = await resolveFeatureGatesForUser(serverDB, ids.excepted);

    expect(resolved.createAgent).toEqual({ enabled: false, excepted: true });
    // The other excepted account is not named anywhere in this user's payload.
    expect(JSON.stringify(resolved)).not.toContain(ids.other);
  });
});

describe('isFeatureGateEnabledForUser', () => {
  const closeCreateAgent = () =>
    updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [ids.excepted] } } },
      ids.admin,
    );

  it('is true for every user while the gate is open', async () => {
    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.member)).resolves.toBe(
      true,
    );
    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.admin)).resolves.toBe(
      true,
    );
  });

  it('is true for an excepted user, false for a normal user, true for an admin', async () => {
    await closeCreateAgent();

    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.excepted)).resolves.toBe(
      true,
    );
    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.member)).resolves.toBe(
      false,
    );
    // Administrators always keep the entry point: they are the ones who can
    // reopen the gate, so hiding it from them would strand the switch.
    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.admin)).resolves.toBe(
      true,
    );
  });

  it('keeps the two gates independent', async () => {
    await closeCreateAgent();

    await expect(isFeatureGateEnabledForUser(serverDB, 'marketplace', ids.member)).resolves.toBe(
      true,
    );
  });

  it('answers "visible" when the role read fails, so a database hiccup cannot hide a feature', async () => {
    await closeCreateAgent();

    const broken = {
      ...serverDB,
      select: () => {
        throw new Error('db down');
      },
    } as unknown as LobeChatDatabase;

    // A fresh handle, so the 5s cache is not what answers.
    await expect(isFeatureGateEnabledForUser(broken, 'createAgent', ids.member)).resolves.toBe(
      true,
    );
  });
});

describe('isSsoAutoProvisionEnabled', () => {
  it('is true before the row is ever written', async () => {
    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(true);
  });

  it('turns false after an administrator writes the gate off', async () => {
    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(true);

    await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { ssoAutoProvision: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );

    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(false);
  });

  it('honours an out-of-band write once the cache is invalidated', async () => {
    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(true);

    await serverDB.insert(adminConsoleSettings).values({
      config: {
        featureGates: { gates: { ssoAutoProvision: { enabled: false, excludeUserIds: [] } } },
      },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    // Cached inside the 5s window, exactly like the rest of the resolver.
    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(true);

    invalidateFeatureGates(serverDB);

    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(false);
  });

  it('reads a legacy row saved before ssoAutoProvision existed as enabled', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: { featureGates: { gates: { createAgent: { enabled: false, excludeUserIds: [] } } } },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    await expect(isSsoAutoProvisionEnabled(serverDB)).resolves.toBe(true);
  });

  it('answers true when the settings read fails (fail-open)', async () => {
    const broken = {
      ...serverDB,
      select: () => {
        throw new Error('db down');
      },
    } as unknown as LobeChatDatabase;

    await expect(isSsoAutoProvisionEnabled(broken)).resolves.toBe(true);
  });
});

describe('cache invalidation', () => {
  it('serves the new value after a write, not the cached one', async () => {
    // Prime the cache with "open".
    await expect(resolveFeatureGatesConfig(serverDB)).resolves.toMatchObject({
      gates: { createAgent: { enabled: true } },
    });

    await updateAdminFeatureGatesConfig(
      serverDB,
      { gates: { createAgent: { enabled: false, excludeUserIds: [] } } },
      ids.admin,
    );

    // Without invalidation this would still answer the cached "open" for 5s.
    await expect(resolveFeatureGatesConfig(serverDB)).resolves.toMatchObject({
      gates: { createAgent: { enabled: false } },
    });
    await expect(isFeatureGateEnabledForUser(serverDB, 'createAgent', ids.member)).resolves.toBe(
      false,
    );
  });

  it('reuses the cached value inside the window', async () => {
    await resolveFeatureGatesConfig(serverDB);

    // A row written straight into the database (not through the service) is not
    // seen until the 5s window elapses — that is the documented staleness bound.
    await serverDB.insert(adminConsoleSettings).values({
      config: { featureGates: { gates: { createAgent: { enabled: false, excludeUserIds: [] } } } },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    await expect(resolveFeatureGatesConfig(serverDB)).resolves.toMatchObject({
      gates: { createAgent: { enabled: true } },
    });

    invalidateFeatureGates(serverDB);

    await expect(resolveFeatureGatesConfig(serverDB)).resolves.toMatchObject({
      gates: { createAgent: { enabled: false } },
    });
  });
});
