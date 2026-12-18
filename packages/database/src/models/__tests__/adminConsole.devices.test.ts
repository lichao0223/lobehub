// @vitest-environment node
import type { AdminDeviceListResult } from '@lobechat/types';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import { agents, devices, users, workspaces } from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { AdminConsoleModel } from '../adminConsole';

const serverDB: LobeChatDatabase = await getTestDB();

const ids = {
  admin: 'admin-console-device-admin',
  alice: 'admin-console-device-alice',
  bob: 'admin-console-device-bob',
};

const ws1 = 'admin-console-device-ws-1';
const ws2 = 'admin-console-device-ws-2';
const ws3 = 'admin-console-device-ws-3';

/** A dangling owner key: no personal row carries it in this fixture. */
const DANGLING_OWNER_KEY = 'cccccccccccccccccccccccccccccccc';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

const modelFor = (userId: string) => new AdminConsoleModel(serverDB, userId);

beforeEach(async () => {
  await serverDB.delete(users);
  await serverDB.insert(users).values([
    { email: 'admin@example.com', id: ids.admin, role: 'admin', username: 'admin' },
    {
      email: 'alice@example.com',
      firstName: 'Alice',
      fullName: 'Alice Zhang',
      id: ids.alice,
      role: 'user',
      username: 'alice',
    },
    {
      email: 'bob@example.com',
      fullName: 'Bob Li',
      id: ids.bob,
      role: 'user',
      username: 'bob',
    },
  ]);
  await serverDB.insert(workspaces).values([
    { id: ws1, name: 'Alpha Team', primaryOwnerId: ids.alice, slug: 'alpha-team' },
    { id: ws2, name: 'Beta Team', primaryOwnerId: ids.bob, slug: 'beta-team' },
    { id: ws3, name: 'Gamma Team', primaryOwnerId: ids.alice, slug: 'gamma-team' },
  ]);

  await serverDB.insert(devices).values([
    // ── Alice's machine: the personal row plus two workspace enrollments ──
    // The personal row is what every other row of the same machine points at;
    // it carries its own `device_id` (null owner key is fine — COALESCE).
    {
      architecture: 'arm64',
      defaultCwd: '/Users/alice/secret-project',
      deviceId: 'alice-personal',
      firstSeenAt: daysAgo(60),
      friendlyName: 'Alice Mac',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(0),
      metadata: { appVersion: '2.0.0', cliVersion: '1.2.3', node: '22.0.0' },
      platform: 'darwin',
      recentCwds: ['/Users/alice/old-project'],
      userId: ids.alice,
      workingDirs: [{ path: '/Users/alice/work' }],
    },
    // Member share (`shareDeviceToWorkspace`).
    {
      architecture: 'arm64',
      deviceId: 'alice-ws1',
      firstSeenAt: daysAgo(20),
      friendlyName: 'Alice Mac',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(1),
      ownerPersonalDeviceId: 'alice-personal',
      platform: 'darwin',
      sharedFromDeviceId: 'alice-personal',
      userId: ids.alice,
      visibility: 'private',
      workspaceId: ws1,
    },
    // Direct enrollment (`lh connect --workspace`): no share origin, but the
    // client reports the owner's personal id.
    {
      architecture: 'arm64',
      deviceId: 'alice-ws3',
      firstSeenAt: daysAgo(15),
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(2),
      ownerPersonalDeviceId: 'alice-personal',
      platform: 'darwin',
      userId: ids.alice,
      visibility: 'public',
      workspaceId: ws3,
    },

    // ── Bob's machine: personal + one workspace enrollment ──
    {
      architecture: 'x64',
      deviceId: 'bob-personal',
      firstSeenAt: daysAgo(90),
      hostname: 'bob-win',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(10),
      platform: 'win32',
      userId: ids.bob,
    },
    {
      architecture: 'x64',
      deviceId: 'bob-ws1',
      firstSeenAt: daysAgo(30),
      hostname: 'bob-win',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(2),
      ownerPersonalDeviceId: 'bob-personal',
      platform: 'win32',
      sharedFromDeviceId: 'bob-personal',
      userId: ids.bob,
      visibility: 'private',
      workspaceId: ws1,
    },

    // ── Legacy direct enrollment: no owner key (S7, degraded to a group) ──
    {
      deviceId: 'legacy-ws2',
      firstSeenAt: daysAgo(40),
      hostname: 'legacy-box',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(8),
      platform: 'linux',
      userId: ids.bob,
      visibility: 'public',
      workspaceId: ws2,
    },

    // ── A share whose origin row is gone: the key stays, the row is safe ──
    {
      deviceId: 'dangling-ws3',
      firstSeenAt: daysAgo(25),
      hostname: 'ghost-box',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(6),
      ownerPersonalDeviceId: DANGLING_OWNER_KEY,
      platform: 'linux',
      // The share origin is gone; the stored pointer is not a 32-hex owner id.
      sharedFromDeviceId: 'deleted-share-origin',
      userId: ids.bob,
      visibility: 'private',
      workspaceId: ws3,
    },

    // ── Same hostname, same platform, different accounts: two devices ──
    {
      architecture: 'x64',
      deviceId: 'fallback-a',
      firstSeenAt: daysAgo(12),
      hostname: 'shared-host',
      identitySource: 'fallback',
      lastSeenAt: daysAgo(4),
      platform: 'linux',
      userId: ids.alice,
    },
    {
      architecture: 'x64',
      deviceId: 'fallback-b',
      firstSeenAt: daysAgo(13),
      hostname: 'shared-host',
      identitySource: 'fallback',
      lastSeenAt: daysAgo(5),
      platform: 'linux',
      userId: ids.bob,
    },
  ]);
});

/**
 * Same deviceId under two personal owners. `lh connect --device-id` pins an
 * explicit id, so the "deviceId mixes in the principal" assumption does not
 * hold for every row: a personal row is identified by (userId, deviceId).
 */
const insertPinnedTwin = async () => {
  await serverDB.insert(devices).values([
    {
      deviceId: 'shared-probe-id',
      hostname: 'alice-pinned',
      identitySource: 'fallback',
      lastSeenAt: daysAgo(4),
      platform: 'linux',
      userId: ids.alice,
    },
    {
      deviceId: 'shared-probe-id',
      hostname: 'bob-pinned',
      identitySource: 'fallback',
      lastSeenAt: daysAgo(5),
      platform: 'win32',
      userId: ids.bob,
    },
  ]);
};

afterEach(async () => {
  await serverDB.delete(users);
});

const groupOf = (result: AdminDeviceListResult, deviceId: string) => {
  const group = result.items.find((item) =>
    item.members.some((member) => member.deviceId === deviceId),
  );
  if (!group) throw new Error(`missing group for ${deviceId}`);
  return group;
};

describe('AdminConsoleModel.listDevices (grouped by machine)', () => {
  it('collapses one owner’s personal row and all its workspace enrollments into one group (R20)', async () => {
    const result = await modelFor(ids.admin).listDevices();

    expect(result.total).toBe(6);
    expect(result.memberTotal).toBe(9);

    const alice = groupOf(result, 'alice-personal') as (typeof result.items)[number];
    expect(alice.memberCount).toBe(3);
    expect(alice.members).toHaveLength(3);
    expect(alice.members.map((member) => member.deviceId).sort()).toEqual([
      'alice-personal',
      'alice-ws1',
      'alice-ws3',
    ]);
    expect(alice).toMatchObject({
      friendlyName: 'Alice Mac',
      groupKind: 'owner-machine',
      membersTruncated: false,
      multiScope: true,
      platform: 'darwin',
      scopes: ['personal', 'workspace'],
    });
    // The two workspace members and the personal member all address Alice.
    expect(alice.members.every((member) => member.ownerId === ids.alice)).toBe(true);
    expect(alice.members.filter((member) => member.scope === 'personal')).toHaveLength(1);
    expect(alice.members.filter((member) => member.scope === 'workspace')).toHaveLength(2);

    // Bob's machine merges the same way, and only with its own rows.
    const bob = groupOf(result, 'bob-personal');
    expect(bob.memberCount).toBe(2);
    expect(bob.members.map((member) => member.deviceId).sort()).toEqual([
      'bob-personal',
      'bob-ws1',
    ]);
    expect(bob.multiScope).toBe(true);
  });

  it('keeps two accounts on the same hostname in two single-member groups (R5, R21, R1)', async () => {
    const result = await modelFor(ids.admin).listDevices();

    const a = groupOf(result, 'fallback-a');
    const b = groupOf(result, 'fallback-b');

    // Same hostname, platform and architecture — merging on any of them (the
    // rejected weak fingerprint) would collapse these into one device.
    expect(a.hostname).toBe('shared-host');
    expect(b.hostname).toBe('shared-host');
    expect(a.groupKey).not.toBe(b.groupKey);
    expect(a.members).toHaveLength(1);
    expect(b.members).toHaveLength(1);

    const searched = await modelFor(ids.admin).listDevices({ q: 'shared-host' });
    expect(searched.total).toBe(2);
    expect(searched.items.every((item) => item.members.length === 1)).toBe(true);

    // R21: U1's personal row and U2's workspace row of the same machine stay two
    // devices — the workspace row hangs off its own owner's key, not U1's.
    await serverDB.insert(devices).values({
      deviceId: 'bob-mirror-ws2',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: daysAgo(3),
      ownerPersonalDeviceId: 'bob-personal',
      platform: 'darwin',
      userId: ids.bob,
      visibility: 'public',
      workspaceId: ws2,
    });

    const mirrored = await modelFor(ids.admin).listDevices({ q: 'alice-mac' });
    expect(mirrored.total).toBe(2);
    // Alice's machine keeps its own three rows; the mirrored workspace row joins
    // Bob's machine (personal + ws1 + ws2), not Alice's.
    expect(groupOf(mirrored, 'alice-personal').memberCount).toBe(3);
    expect(groupOf(mirrored, 'bob-mirror-ws2').memberCount).toBe(3);
  });

  it('keeps a half-updated machine in one group (R11)', async () => {
    // The personal row has no owner key at all; the workspace row has one. The
    // group key uses the personal row's own device_id, so they still meet.
    const result = await modelFor(ids.admin).listDevices();
    const alice = groupOf(result, 'alice-personal');

    expect(alice.memberCount).toBe(3);
    expect(result.items.filter((item) => item.members.length > 1)).toHaveLength(2);
  });

  it('degrades rows without an owner key or with a dangling share origin safely (R10)', async () => {
    const result = await modelFor(ids.admin).listDevices();

    // No owner key at all: a single-member workspace group.
    const legacy = groupOf(result, 'legacy-ws2');
    expect(legacy.memberCount).toBe(1);
    expect(legacy.scopes).toEqual(['workspace']);
    expect(legacy.groupKind).toBe('singleton');

    // Share origin deleted: the row is still listed, grouped by its own key.
    const dangling = groupOf(result, 'dangling-ws3');
    expect(dangling.memberCount).toBe(1);
    expect(dangling.members[0]).toMatchObject({
      deviceId: 'dangling-ws3',
      scope: 'workspace',
      visibility: 'private',
      workspaceId: ws3,
    });
  });

  it('never exposes the owner personal id, only an opaque group key (R16)', async () => {
    const result = await modelFor(ids.admin).listDevices();
    const serialized = JSON.stringify(result);

    for (const group of result.items) {
      expect(group.groupKey).toMatch(/^g:[0-9a-f]{24}$/);
      expect(group).not.toHaveProperty('ownerPersonalDeviceId');
      for (const member of group.members) {
        expect(member).not.toHaveProperty('ownerPersonalDeviceId');
        expect(member).not.toHaveProperty('metadata');
        expect(member).not.toHaveProperty('defaultCwd');
      }
    }

    // The dangling row's key has no device row carrying it, so its raw value
    // must not appear anywhere in the response.
    expect(serialized).not.toContain(DANGLING_OWNER_KEY);
    // Filesystem paths and raw metadata never leave the database.
    expect(serialized).not.toContain('/Users/alice');
    expect(serialized).not.toContain('"node"');
  });

  it('keeps the group key non-addressable: getDevice(groupKey) is NOT_FOUND (R17)', async () => {
    const model = modelFor(ids.admin);
    const group = groupOf(await model.listDevices(), 'alice-personal');

    expect(await model.getDevice(group.groupKey, { workspaceId: null })).toBeUndefined();
    // And the members it carries are addressable as rows.
    expect(
      await model.getDevice('alice-personal', { ownerId: ids.alice, workspaceId: null }),
    ).toMatchObject({ deviceId: 'alice-personal' });
  });

  it('leaves presence to the gateway probe; the model never invents it (R8 input side)', async () => {
    const result = await modelFor(ids.admin).listDevices();

    expect(result.items.every((group) => group.online === 'unknown')).toBe(true);
    expect(result.items.every((group) => group.channelCount === 0)).toBe(true);
    expect(result.items.every((group) => group.members.every((m) => m.online === 'unknown'))).toBe(
      true,
    );
    expect(result.onlineStats).toEqual({ offline: 0, online: 0, unknown: 0 });
  });

  it('filters at the member level and returns the whole group (R14, R15)', async () => {
    const model = modelFor(ids.admin);

    // scope: a group matches when it holds such a member.
    expect((await model.listDevices({ scope: 'personal' })).total).toBe(4);
    expect((await model.listDevices({ scope: 'workspace' })).total).toBe(4);

    // scope: 'multi' is the group-level predicate.
    const multi = await model.listDevices({ scope: 'multi' });
    expect(multi.total).toBe(2);
    expect(multi.items.every((item) => item.multiScope)).toBe(true);
    expect(multi.items.map((item) => item.memberCount).sort()).toEqual([2, 3]);

    // A workspace hit still returns the machine's other members.
    const ws1Groups = await model.listDevices({ workspaceId: ws1 });
    expect(ws1Groups.total).toBe(2);
    expect(
      groupOf(ws1Groups, 'alice-ws1')
        .members.map((m) => m.deviceId)
        .sort(),
    ).toEqual(['alice-personal', 'alice-ws1', 'alice-ws3']);

    // A keyword on a workspace name pulls in every group holding a member in
    // that workspace: Alice's machine (personal + ws1 + ws3) and the dangling
    // ws3 row. Each comes back whole.
    const byWorkspaceName = await model.listDevices({ q: 'Gamma Team' });
    expect(byWorkspaceName.total).toBe(2);
    expect(groupOf(byWorkspaceName, 'alice-personal').memberCount).toBe(3);
    expect(groupOf(byWorkspaceName, 'dangling-ws3').memberCount).toBe(1);

    expect((await model.listDevices({ visibility: 'private' })).total).toBe(3);
    expect((await model.listDevices({ visibility: 'public' })).total).toBe(2);
    expect((await model.listDevices({ platform: 'linux' })).total).toBe(4);
    expect((await model.listDevices({ platform: 'win32' })).total).toBe(1);

    const byOwner = await model.listDevices({ q: 'bob@example.com' });
    expect(byOwner.total).toBe(4);
    expect(new Set(byOwner.items.map((item) => item.memberCount))).toEqual(new Set([1, 2]));
  });

  it('paginates groups deterministically and counts groups in total', async () => {
    const model = modelFor(ids.admin);

    const first = await model.listDevices({ page: 1, pageSize: 2 });
    const second = await model.listDevices({ page: 2, pageSize: 2 });
    const third = await model.listDevices({ page: 3, pageSize: 2 });

    expect(first.total).toBe(6);
    expect(first.items).toHaveLength(2);
    expect(groupOf(first, 'alice-personal').memberCount).toBe(3);
    expect(groupOf(first, 'bob-personal').memberCount).toBe(2);
    expect(second.items).toHaveLength(2);
    expect(third.items).toHaveLength(2);
    // Three pages of two cover every group exactly once.
    const seen = [...first.items, ...second.items, ...third.items].map((item) => item.groupKey);
    expect(new Set(seen).size).toBe(6);

    const clamped = await model.listDevices({ pageSize: 1000 });
    expect(clamped.pageSize).toBe(100);
  });
});

describe('AdminConsoleModel.listDevices (rows removed)', () => {
  it('shrinks the machine group when a workspace enrollment is removed from the admin console', async () => {
    const before = await modelFor(ids.admin).listDevices();
    expect(groupOf(before, 'alice-personal').memberCount).toBe(3);

    // `lh device remove` / console removal deletes the workspace row only.
    await serverDB
      .delete(devices)
      .where(and(eq(devices.workspaceId, ws1), eq(devices.deviceId, 'alice-ws1')));

    const after = await modelFor(ids.admin).listDevices();
    const alice = groupOf(after, 'alice-personal');
    expect(alice).toMatchObject({
      memberCount: 2,
      multiScope: true,
      scopes: ['personal', 'workspace'],
    });
    expect(alice.members.map((member) => member.deviceId).sort()).toEqual([
      'alice-personal',
      'alice-ws3',
    ]);
    // The machine stays visible as one row; only the member count drops.
    expect(after.items.some((item) => item.members.some((m) => m.deviceId === 'alice-ws1'))).toBe(
      false,
    );
  });

  it('falls back to a single-member personal group when every share is revoked', async () => {
    await serverDB.delete(devices).where(eq(devices.workspaceId, ws1));
    await serverDB.delete(devices).where(eq(devices.workspaceId, ws3));

    const result = await modelFor(ids.admin).listDevices();
    const alice = groupOf(result, 'alice-personal');

    expect(alice).toMatchObject({
      // No workspace member carries the owner key any more, so the group is a
      // plain single-member machine group (`groupKind` is display-only).
      groupKind: 'singleton',
      memberCount: 1,
      multiScope: false,
      scopes: ['personal'],
    });
    expect(alice.members).toHaveLength(1);
    expect(alice.members[0]).toMatchObject({ deviceId: 'alice-personal', scope: 'personal' });
  });

  it('drops the workspace row with the workspace and never leaves an empty group', async () => {
    // `workspace_id` cascades: deleting the workspace deletes its enrollments.
    await serverDB.delete(workspaces).where(eq(workspaces.id, ws3));

    const result = await modelFor(ids.admin).listDevices();

    // Alice loses the ws3 enrollment; the dangling ws3 row is gone with it.
    expect(groupOf(result, 'alice-personal').memberCount).toBe(2);
    expect(
      result.items.some((item) => item.members.some((m) => m.deviceId === 'dangling-ws3')),
    ).toBe(false);
    expect(result.items.some((item) => item.members.some((m) => m.deviceId === 'alice-ws3'))).toBe(
      false,
    );

    // Every remaining group still has at least one member, and the group count
    // and member count agree with the surviving rows.
    expect(result.items.every((item) => item.members.length > 0)).toBe(true);
    expect(result.total).toBe(5);
    expect(result.memberTotal).toBe(7);
  });

  it('keeps fallback and managed-cloud devices in their own single-member groups', async () => {
    await serverDB.insert(devices).values({
      deviceId: 'managed-cloud-1',
      hostname: 'alice-mac.local',
      identitySource: 'managed-cloud-device',
      lastSeenAt: daysAgo(1),
      platform: 'darwin',
      userId: ids.alice,
    });

    const result = await modelFor(ids.admin).listDevices();

    const fallbackA = groupOf(result, 'fallback-a');
    const fallbackB = groupOf(result, 'fallback-b');
    // A fallback id has no machine identity to merge on.
    expect(fallbackA).toMatchObject({ groupKind: 'singleton', memberCount: 1, multiScope: false });
    expect(fallbackB).toMatchObject({ groupKind: 'singleton', memberCount: 1, multiScope: false });
    expect(fallbackA.groupKey).not.toBe(fallbackB.groupKey);

    // Managed cloud rows are server-owned: same owner, same hostname as Alice's
    // machine, still its own group.
    const managed = groupOf(result, 'managed-cloud-1');
    expect(managed).toMatchObject({ groupKind: 'managed', memberCount: 1, multiScope: false });
    expect(managed.groupKey).not.toBe(groupOf(result, 'alice-personal').groupKey);
  });
});

describe('AdminConsoleModel.getDevice', () => {
  it('reads a personal device with the owner-visible paths and whitelisted metadata only', async () => {
    const device = await modelFor(ids.admin).getDevice('alice-personal', { workspaceId: null });

    expect(device).toMatchObject({
      appVersion: '2.0.0',
      channels: [],
      cliVersion: '1.2.3',
      defaultCwd: '/Users/alice/secret-project',
      deviceId: 'alice-personal',
      hasFixedAgentBinding: false,
      scope: 'personal',
      visibility: null,
      workingDirs: [{ path: '/Users/alice/work' }],
    });
    // The detail mirrors the owner's own device page, but the deprecated
    // `recentCwds` column and the raw metadata blob still never leave the DB.
    for (const key of ['recentCwds', 'metadata', 'ownerPersonalDeviceId']) {
      expect(device).not.toHaveProperty(key);
    }
    expect(JSON.stringify(device)).not.toContain('old-project');
  });

  it('reads another member’s private workspace device by (workspaceId, deviceId)', async () => {
    const device = await modelFor(ids.admin).getDevice('bob-ws1', { workspaceId: ws1 });

    expect(device).toMatchObject({
      deviceId: 'bob-ws1',
      scope: 'workspace',
      sharedFromDeviceId: 'bob-personal',
      visibility: 'private',
      workspace: { name: 'Alpha Team', slug: 'alpha-team', workspaceId: ws1 },
    });
  });

  it('does not cross the personal / workspace pools', async () => {
    const model = modelFor(ids.admin);

    expect(await model.getDevice('alice-personal', { workspaceId: ws1 })).toBeUndefined();
    expect(await model.getDevice('alice-ws1', { workspaceId: null })).toBeUndefined();
    expect(await model.getDevice('missing-device', { workspaceId: null })).toBeUndefined();
  });

  it('addresses a personal row by (ownerId, deviceId) when two owners share an id', async () => {
    await insertPinnedTwin();
    const model = modelFor(ids.admin);

    const alice = await model.getDevice('shared-probe-id', {
      ownerId: ids.alice,
      workspaceId: null,
    });
    const bob = await model.getDevice('shared-probe-id', { ownerId: ids.bob, workspaceId: null });

    // Getting this wrong shows the administrator somebody else's machine.
    expect(alice).toMatchObject({ deviceId: 'shared-probe-id', hostname: 'alice-pinned' });
    expect(alice?.owner).toMatchObject({ email: 'alice@example.com', userId: ids.alice });
    expect(bob).toMatchObject({ deviceId: 'shared-probe-id', hostname: 'bob-pinned' });
    expect(bob?.owner).toMatchObject({ email: 'bob@example.com', userId: ids.bob });
  });

  it('refuses an ambiguous personal id instead of picking an arbitrary row', async () => {
    await insertPinnedTwin();

    // Legacy callers omit ownerId; with two owners the address is ambiguous, so
    // the console must say "not found" rather than silently show one of them.
    expect(
      await modelFor(ids.admin).getDevice('shared-probe-id', { workspaceId: null }),
    ).toBeUndefined();

    // A unique personal id stays addressable without ownerId.
    expect(
      await modelFor(ids.admin).getDevice('bob-personal', { workspaceId: null }),
    ).toMatchObject({ deviceId: 'bob-personal', hostname: 'bob-win' });
  });

  it('reports a fixed agent binding as a boolean only', async () => {
    await serverDB.insert(agents).values({
      agencyConfig: {
        boundDeviceId: 'alice-ws3',
        executionTarget: 'device',
        executionTargetSelectionPolicy: 'fixed',
      },
      id: 'admin-device-fixed-agent',
      title: 'Fixed agent',
      userId: ids.alice,
      workspaceId: ws3,
    });

    const device = await modelFor(ids.admin).getDevice('alice-ws3', { workspaceId: ws3 });
    expect(device?.hasFixedAgentBinding).toBe(true);
    expect(JSON.stringify(device)).not.toContain('admin-device-fixed-agent');
  });
});

describe('AdminConsoleModel.getDeviceStats', () => {
  it('counts machines, not rows, and reports the multi-scope overlap', async () => {
    const stats = await modelFor(ids.admin).getDeviceStats();

    expect(stats).toEqual({
      activeLast7d: 5,
      byPlatform: { darwin: 1, linux: 4, win32: 1 },
      multiScope: 2,
      personal: 4,
      rowTotal: 9,
      total: 6,
      workspace: 4,
      workspaceCount: 3,
    });
  });

  it('returns zeroes on an empty deployment', async () => {
    await serverDB.delete(devices);

    const stats = await modelFor(ids.admin).getDeviceStats();
    expect(stats).toEqual({
      activeLast7d: 0,
      byPlatform: {},
      multiScope: 0,
      personal: 0,
      rowTotal: 0,
      total: 0,
      workspace: 0,
      workspaceCount: 0,
    });
  });
});
