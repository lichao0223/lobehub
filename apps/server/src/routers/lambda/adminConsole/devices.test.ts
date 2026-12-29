// @vitest-environment node
import type { AdminDeviceGroup, AdminDeviceGroupMember } from '@lobechat/types';
import { MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import {
  agents,
  devices,
  environmentInstances,
  environments,
  users,
  workspaces,
} from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { collectPrincipals, probePrincipals, resolveOnlineStates, tallyOnline } from './devices';
import { adminConsoleRouter } from './index';

const mocks = vi.hoisted(() => ({
  getServerDB: vi.fn(),
  isConfigured: true,
  readDeviceList: vi.fn(),
  unenrollWorkspace: vi.fn(),
  onManagedDeviceRemoved: vi.fn(),
}));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));
vi.mock('@/business/server/managedDevice', () => ({
  onManagedDeviceRemoved: mocks.onManagedDeviceRemoved,
}));
// Presence reads go through the gateway singleton only; the rest of the service
// stays real so the admin router keeps its production import graph.
vi.mock('@/server/services/deviceGateway', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deviceGateway: {
    get isConfigured() {
      return mocks.isConfigured;
    },
    // The failure-aware read: the admin overview must be able to tell "no
    // devices online" from "the gateway did not answer".
    readDeviceList: mocks.readDeviceList,
    unenrollWorkspace: mocks.unenrollWorkspace,
  },
}));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = {
  admin: 'admin-devices-admin',
  alice: 'admin-devices-alice',
  bob: 'admin-devices-bob',
};

const ws = 'admin-devices-ws';

/** A live gateway device as `deviceGateway.readDeviceList` returns it. */
const live = (deviceId: string, channelCount = 1) => ({
  channels: Array.from({ length: channelCount }, (_, index) => ({
    channel: 'desktop',
    connectedAt: '2026-01-01T00:00:00.000Z',
    connectionId: `${deviceId}-${index}`,
  })),
  deviceId,
  hostname: `${deviceId}.local`,
  lastSeen: '2026-01-01T00:00:00.000Z',
  online: true,
  platform: 'linux',
});

/** A readable pool, as `readDeviceList` reports it. */
const readable = (devices: ReturnType<typeof live>[]) => ({ devices, ok: true as const });

/** Alice's laptop has two channels; the workspace machine has one. */
const gatewayAnswer = async (userId: string, workspaceId?: string) => {
  if (workspaceId === ws) return readable([live('ws-shared')]);
  if (userId === ids.alice) return readable([live('alice-laptop', 2)]);
  return readable([]);
};

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);
const admin = () => callerFor(ids.admin);

const groupOf = (items: AdminDeviceGroup[], deviceId: string) => {
  const group = items.find((item) => item.members.some((member) => member.deviceId === deviceId));
  if (!group) throw new Error(`missing group for ${deviceId}`);
  return group;
};

beforeEach(async () => {
  mocks.isConfigured = true;
  mocks.getServerDB.mockResolvedValue(serverDB);
  mocks.readDeviceList.mockReset();
  mocks.readDeviceList.mockImplementation(gatewayAnswer);
  mocks.unenrollWorkspace.mockReset().mockResolvedValue({ success: true });
  mocks.onManagedDeviceRemoved.mockReset().mockResolvedValue(undefined);

  await serverDB.delete(users);
  await serverDB.insert(users).values([
    { email: 'admin@example.com', id: ids.admin, role: 'admin', username: 'admin' },
    { email: 'alice@example.com', fullName: 'Alice Zhang', id: ids.alice, username: 'alice' },
    { email: 'bob@example.com', id: ids.bob, username: 'bob' },
  ]);
  await serverDB.insert(workspaces).values({
    id: ws,
    name: 'Alpha Team',
    primaryOwnerId: ids.alice,
    slug: 'alpha-team',
  });

  await serverDB.insert(devices).values([
    {
      // Private filesystem fields must never reach the admin projection.
      defaultCwd: '/Users/alice/secret-project',
      deviceId: 'alice-laptop',
      friendlyName: 'Alice Laptop',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      platform: 'darwin',
      userId: ids.alice,
      workingDirs: [{ path: '/Users/alice/work' }],
    },
    {
      deviceId: 'alice-spare',
      hostname: 'alice-nuc.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      platform: 'linux',
      userId: ids.alice,
    },
    {
      deviceId: 'bob-desktop',
      hostname: 'bob-win.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      platform: 'win32',
      userId: ids.bob,
    },
    {
      deviceId: 'ws-shared',
      hostname: 'ws-box.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      ownerPersonalDeviceId: 'bob-desktop',
      platform: 'linux',
      sharedFromDeviceId: 'bob-desktop',
      userId: ids.bob,
      visibility: 'private',
      workspaceId: ws,
    },
  ]);
});

afterEach(async () => {
  // Environments keep their owner with ON DELETE RESTRICT, and their instances
  // keep the device row the same way — clear both before the users.
  await serverDB.delete(environmentInstances);
  await serverDB.delete(environments);
  await serverDB.delete(users);
});

describe('admin device access', () => {
  it('rejects a normal user and an anonymous caller on all three procedures', async () => {
    const member = callerFor(ids.alice);

    await expect(member.listDevices()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'ADMIN_REQUIRED',
    });
    await expect(member.getDevice({ deviceId: 'alice-laptop' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'ADMIN_REQUIRED',
    });
    await expect(member.getDeviceStats()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'ADMIN_REQUIRED',
    });

    const anonymous = callerFor();
    await expect(anonymous.listDevices()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    expect(mocks.readDeviceList).not.toHaveBeenCalled();
  });

  it('lists one machine per group across owners and workspaces', async () => {
    const result = await admin().listDevices();

    expect(result.total).toBe(3);
    expect(result.memberTotal).toBe(4);

    // Bob's workspace enrollment merges into his machine's group.
    const bob = groupOf(result.items, 'bob-desktop');
    expect(bob.members.map((member) => member.deviceId).sort()).toEqual([
      'bob-desktop',
      'ws-shared',
    ]);
    expect(bob.multiScope).toBe(true);
    expect(bob.members.find((member) => member.scope === 'workspace')).toMatchObject({
      workspaceId: ws,
      workspaceName: 'Alpha Team',
      visibility: 'private',
    });

    const laptop = groupOf(result.items, 'alice-laptop');
    expect(laptop.members).toHaveLength(1);
    expect(laptop.members[0].ownerId).toBe(ids.alice);
    expect(laptop).toMatchObject({ friendlyName: 'Alice Laptop', scopes: ['personal'] });
    expect(JSON.stringify(laptop)).not.toContain('/Users/alice');
  });
});

describe('listDevices presence', () => {
  it('marks a group online when any member is online, and sums channels', async () => {
    // Alice's laptop answers with two live channels; the personal group holding
    // it is online with 2, the workspace group with 1.
    const result = await admin().listDevices();

    expect(groupOf(result.items, 'alice-laptop')).toMatchObject({
      channelCount: 2,
      online: 'online',
    });
    expect(groupOf(result.items, 'ws-shared')).toMatchObject({ channelCount: 1, online: 'online' });
    // Probed principals that do not report the device mean offline, not unknown.
    expect(groupOf(result.items, 'alice-spare')).toMatchObject({
      channelCount: 0,
      online: 'offline',
    });

    expect(result.onlineStats).toEqual({ offline: 1, online: 2, unknown: 0 });
  });

  it('does not fold an unknown member into offline (R8)', async () => {
    // Alice's personal pool is unreadable (unknown); her workspace enrollment
    // lives in Bob's workspace pool, which answers and misses → offline.
    mocks.readDeviceList.mockImplementation(async (userId: string, workspaceId?: string) => {
      if (workspaceId === ws) return readable([]);
      if (userId === ids.alice) return { ok: false, reason: 'DEVICE_GATEWAY_UNREACHABLE' };
      return readable([]);
    });

    await serverDB.insert(devices).values({
      deviceId: 'alice-ws-extra',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      ownerPersonalDeviceId: 'alice-laptop',
      platform: 'darwin',
      userId: ids.alice,
      visibility: 'public',
      workspaceId: ws,
    });

    const result = await admin().listDevices();
    const alice = groupOf(result.items, 'alice-laptop');

    // online > unknown > offline: one unknown member outranks the offline one.
    expect(alice.online).toBe('unknown');
    expect(alice.members.map((member) => [member.deviceId, member.online])).toEqual(
      expect.arrayContaining([
        ['alice-laptop', 'unknown'],
        ['alice-ws-extra', 'offline'],
      ]),
    );
  });

  it('probes each principal once and addresses workspace pools by workspace', async () => {
    await admin().listDevices();

    // (alice, personal), (bob, personal), (bob, workspace) — the two rows of
    // Bob's machine share one personal principal plus one workspace principal.
    expect(mocks.readDeviceList).toHaveBeenCalledTimes(3);
    expect(mocks.readDeviceList).toHaveBeenCalledWith(ids.alice, undefined);
    expect(mocks.readDeviceList).toHaveBeenCalledWith(ids.bob, undefined);
    expect(mocks.readDeviceList).toHaveBeenCalledWith(ids.bob, ws);
  });

  it('answers unknown without a gateway request when the gateway is not configured', async () => {
    mocks.isConfigured = false;

    const result = await admin().listDevices();

    expect(result.items.every((item) => item.online === 'unknown')).toBe(true);
    expect(result.onlineStats).toEqual({ offline: 0, online: 0, unknown: 3 });
    expect(mocks.readDeviceList).not.toHaveBeenCalled();
  });

  it('answers unknown when the gateway request rejects', async () => {
    mocks.readDeviceList.mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await admin().listDevices();

    expect(result.items.every((item) => item.online === 'unknown')).toBe(true);
    expect(result.onlineStats).toEqual({ offline: 0, online: 0, unknown: 3 });
  });

  it('answers unknown, never offline, when the gateway reports an unreadable pool', async () => {
    // The gateway read failed and said so. An administrator must see "we could
    // not ask", not a page full of devices marked offline.
    mocks.readDeviceList.mockResolvedValue({ ok: false, reason: 'DEVICE_GATEWAY_UNREACHABLE' });

    const result = await admin().listDevices();

    expect(result.items.every((item) => item.online === 'unknown')).toBe(true);
    expect(result.onlineStats).toEqual({ offline: 0, online: 0, unknown: 3 });
  });

  it('narrows by the resolved presence state and keeps total in machines', async () => {
    const online = await admin().listDevices({ online: 'online' });
    expect(online.items.map((item) => item.members[0].deviceId).sort()).toEqual([
      'alice-laptop',
      'ws-shared',
    ]);
    expect(online.onlineStats).toEqual({ offline: 0, online: 2, unknown: 0 });
    // The page shortens; `total` stays the group count of the SQL filters.
    expect(online.total).toBe(3);

    mocks.isConfigured = false;
    const unknown = await admin().listDevices({ online: 'unknown' });
    expect(unknown.items).toHaveLength(3);
    expect(unknown.onlineStats).toEqual({ offline: 0, online: 0, unknown: 3 });
  });
});

describe('listDevices filters', () => {
  it('paginates groups and keeps the group total', async () => {
    const result = await admin().listDevices({ page: 2, pageSize: 2 });

    expect(result.items).toHaveLength(1);
    expect(result).toMatchObject({ page: 2, pageSize: 2, total: 3 });
  });

  it('filters by scope, workspace, visibility, platform, multi and search', async () => {
    expect((await admin().listDevices({ scope: 'personal' })).total).toBe(3);

    const workspace = await admin().listDevices({ scope: 'workspace' });
    expect(workspace.items).toHaveLength(1);
    expect(groupOf(workspace.items, 'ws-shared').memberCount).toBe(2);

    const multi = await admin().listDevices({ scope: 'multi' });
    expect(multi.total).toBe(1);
    expect(multi.items[0].multiScope).toBe(true);

    expect((await admin().listDevices({ workspaceId: ws })).total).toBe(1);
    expect((await admin().listDevices({ visibility: 'private' })).total).toBe(1);
    expect((await admin().listDevices({ visibility: 'public' })).total).toBe(0);
    expect((await admin().listDevices({ platform: 'win32' })).total).toBe(1);

    // Search covers names, hostnames and owner identity; a hit returns the
    // whole group, not just the matching member.
    const byHostname = await admin().listDevices({ q: 'nuc' });
    expect(byHostname.items).toHaveLength(1);
    expect(byHostname.items[0].members).toHaveLength(1);

    const byOwner = await admin().listDevices({ q: 'bob' });
    expect(byOwner.total).toBe(1);
    expect(groupOf(byOwner.items, 'ws-shared').memberCount).toBe(2);
  });

  it('rejects a page size above the cap', async () => {
    await expect(admin().listDevices({ pageSize: 101 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});

describe('getDevice', () => {
  it('returns live channels plus the owner-visible directories, never raw metadata', async () => {
    const device = await admin().getDevice({ deviceId: 'alice-laptop' });

    expect(device).toMatchObject({ channelCount: 2, online: 'online' });
    expect(device.channels).toHaveLength(2);
    expect(device.channels[0]).toMatchObject({ channel: 'desktop' });
    expect(device.channels[0].connectedAt).toBeInstanceOf(Date);
    // Detail mirrors the owner's own device page, so its directories are part
    // of the answer; the deprecated `recentCwds` and the raw metadata blob are not.
    expect(device).toMatchObject({
      defaultCwd: '/Users/alice/secret-project',
      workingDirs: [{ path: '/Users/alice/work' }],
    });
    expect(JSON.stringify(device)).not.toContain('old-project');
    expect(device).not.toHaveProperty('metadata');
  });

  it('addresses workspace rows explicitly and reports NOT_FOUND otherwise', async () => {
    const shared = await admin().getDevice({ deviceId: 'ws-shared', workspaceId: ws });
    expect(shared).toMatchObject({ online: 'online' });
    expect(shared.workspace).toMatchObject({ workspaceId: ws });

    // The row exists, but not under the personal pool / another workspace.
    await expect(admin().getDevice({ deviceId: 'ws-shared' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      admin().getDevice({ deviceId: 'ws-shared', workspaceId: 'other-ws' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('marks a probed miss offline and a failed probe unknown', async () => {
    const offline = await admin().getDevice({ deviceId: 'bob-desktop' });
    expect(offline).toMatchObject({ channelCount: 0, online: 'offline' });
    expect(offline.channels).toEqual([]);

    mocks.readDeviceList.mockRejectedValue(new Error('gateway down'));
    const unknown = await admin().getDevice({ deviceId: 'bob-desktop' });
    expect(unknown).toMatchObject({ channelCount: 0, online: 'unknown' });

    mocks.isConfigured = false;
    expect(await admin().getDevice({ deviceId: 'alice-laptop' })).toMatchObject({
      online: 'unknown',
    });
  });
});

describe('getDeviceStats', () => {
  it('forwards the machine counters without touching the gateway', async () => {
    const stats = await admin().getDeviceStats();

    expect(stats).toMatchObject({
      activeLast7d: 3,
      multiScope: 1,
      personal: 3,
      rowTotal: 4,
      total: 3,
      workspace: 1,
      workspaceCount: 1,
    });
    expect(stats.byPlatform).toEqual({ darwin: 1, linux: 2 });
    expect(mocks.readDeviceList).not.toHaveBeenCalled();
  });
});

// ── pure presence helpers ────────────────────────────────────────────────

const member = (
  deviceId: string,
  options: { ownerId?: string; scope?: 'personal' | 'workspace'; workspaceId?: string | null } = {},
): AdminDeviceGroupMember => {
  const { ownerId = ids.alice, scope = 'personal', workspaceId = null } = options;

  return {
    architecture: null,
    channelCount: 0,
    deviceId,
    firstSeenAt: new Date(),
    friendlyName: null,
    hostname: null,
    identitySource: 'machine-id',
    lastSeenAt: new Date(),
    online: 'unknown',
    ownerId,
    platform: 'darwin',
    scope,
    visibility: null,
    workspaceId,
    workspaceName: null,
  };
};

const group = (
  members: AdminDeviceGroupMember[],
  options: Partial<AdminDeviceGroup> = {},
): AdminDeviceGroup => ({
  architecture: null,
  architectureMixed: false,
  channelCount: 0,
  firstSeenAt: new Date(),
  friendlyName: null,
  groupKey: 'g:test',
  groupKind: 'owner-machine',
  hostname: null,
  lastSeenAt: new Date(),
  memberCount: members.length,
  members,
  membersTruncated: false,
  multiScope: members.length > 1,
  online: 'unknown',
  platform: null,
  platformMixed: false,
  scopes: ['personal', 'workspace'],
  ...options,
});

describe('presence helpers', () => {
  it('deduplicates members into principals, newest member of every group first', () => {
    const principals = collectPrincipals([
      group([member('a'), member('a-ws', { scope: 'workspace', workspaceId: ws })]),
      group([member('b', { ownerId: ids.bob })]),
      // Same principal as the previous group: probed once.
      group([member('c', { ownerId: ids.bob })]),
    ]);

    expect(principals).toEqual([
      { userId: ids.alice, workspaceId: null },
      { userId: ids.bob, workspaceId: null },
      { userId: ids.alice, workspaceId: ws },
    ]);
  });

  it('resolves member states, then aggregates the group (R8)', () => {
    const probes = new Map([
      [`${ids.alice}::`, { devices: new Map([['a', live('a', 3)]]), ok: true as const }],
      [`${ids.alice}::${ws}`, { ok: false as const }],
    ]);

    const groups = resolveOnlineStates(
      [
        group([member('a'), member('a-ws', { scope: 'workspace', workspaceId: ws })]),
        group([member('b'), member('c')]),
        group([member('d')]),
      ],
      probes,
    );

    // Online wins over unknown; all-unknown group stays unknown; all-offline is
    // the only way a group becomes offline.
    expect(groups.map((item) => [item.online, item.channelCount])).toEqual([
      ['online', 3],
      ['offline', 0],
      ['offline', 0],
    ]);
    expect(groups[0].members.map((item) => [item.deviceId, item.online])).toEqual([
      ['a', 'online'],
      ['a-ws', 'unknown'],
    ]);
    expect(tallyOnline(groups)).toEqual({ offline: 2, online: 1, unknown: 0 });

    const allUnknown = resolveOnlineStates([group([member('z')])], new Map());
    expect(allUnknown[0].online).toBe('unknown');
  });

  it('makes no request when the gateway is not configured', async () => {
    const read = vi.fn();

    const probes = await probePrincipals([{ userId: ids.alice, workspaceId: null }], {
      configured: false,
      read,
    });

    expect(read).not.toHaveBeenCalled();
    expect(probes.size).toBe(0);
  });

  it('bounds concurrency to 5 probes in flight', async () => {
    let active = 0;
    let peak = 0;
    const read = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return readable([]);
    };

    const principals = Array.from({ length: 12 }, (_, index) => ({
      userId: `user-${index}`,
      workspaceId: null,
    }));
    const probes = await probePrincipals(principals, { read, timeoutMs: 1000 });

    expect(probes.size).toBe(12);
    expect(peak).toBe(5);
  });

  it('records an unreadable pool as a failed probe, not an empty one', async () => {
    const probes = await probePrincipals([{ userId: ids.alice, workspaceId: null }], {
      read: async () => ({ ok: false, reason: 'DEVICE_GATEWAY_UNREACHABLE' }),
    });

    expect(probes.get(`${ids.alice}::`)).toEqual({ ok: false });
  });

  it('drops principals that outlive the budget and ignores their late results', async () => {
    let release: ((value: ReturnType<typeof readable>) => void) | undefined;
    const stuck = new Promise<ReturnType<typeof readable>>((resolve) => {
      release = resolve;
    });
    const read = (principal: { userId: string }) =>
      principal.userId === 'slow' ? stuck : Promise.resolve(readable([]));

    const probes = await probePrincipals(
      [
        { userId: 'fast', workspaceId: null },
        { userId: 'slow', workspaceId: null },
      ],
      { read, timeoutMs: 20 },
    );

    expect([...probes.values()].every((probe) => probe.ok)).toBe(true);
    expect(probes.size).toBe(1);

    // The abandoned request settles after the answer went out: the returned map
    // must not change.
    release?.(readable([]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(probes.size).toBe(1);
  });
});

describe('admin device removal', () => {
  it('rejects non-admins, incomplete and ambiguous targets', async () => {
    await expect(
      callerFor(ids.alice).removeDevice({ deviceId: 'bob-desktop', ownerId: ids.bob }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(admin().removeDevice({ deviceId: 'bob-desktop' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(
      admin().removeDevice({ deviceId: 'ws-shared', ownerId: ids.bob, workspaceId: ws }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await admin().listDevices()).memberTotal).toBe(4);
  });

  it('removes only the selected personal registration, including when another owner uses the id', async () => {
    await serverDB.insert(devices).values({
      deviceId: 'bob-desktop',
      identitySource: 'machine-id',
      userId: ids.alice,
    });
    await expect(
      admin().removeDevice({ deviceId: 'bob-desktop', ownerId: ids.bob }),
    ).resolves.toEqual({
      success: true,
    });
    const result = await admin().listDevices();
    expect(
      result.items
        .flatMap((group) => group.members)
        .filter((item) => item.deviceId === 'bob-desktop'),
    ).toMatchObject([{ ownerId: ids.alice }]);
    expect(
      result.items.flatMap((group) => group.members).some((item) => item.deviceId === 'ws-shared'),
    ).toBe(true);
  });

  it('removes one private workspace registration without deleting its personal registration', async () => {
    await expect(admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws })).resolves.toEqual(
      {
        success: true,
      },
    );
    expect(mocks.unenrollWorkspace).toHaveBeenCalledWith({
      deviceId: 'ws-shared',
      userId: ids.bob,
      workspaceId: ws,
    });
    const result = await admin().listDevices();
    expect(result.memberTotal).toBe(3);
    expect(groupOf(result.items, 'bob-desktop').members).toHaveLength(1);
  });

  it('removes a workspace registration whose environment instances are pinned on it', async () => {
    const row = await serverDB.query.devices.findFirst({
      where: (table, { eq }) => eq(table.deviceId, 'ws-shared'),
    });
    const [environment] = await serverDB
      .insert(environments)
      .values({ configuration: {}, name: 'Shared box', userId: ids.bob, workspaceId: ws })
      .returning();
    await serverDB.insert(environmentInstances).values({
      configurationSnapshot: {},
      deviceId: row!.id,
      environmentId: environment.id,
      kind: 'device',
      name: 'Folder',
      workingDirectory: '/srv/project',
    });

    await expect(admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws })).resolves.toEqual(
      { success: true },
    );
    expect(await serverDB.select().from(environmentInstances)).toEqual([]);
  });

  it('removes a personal registration whose environment instances are pinned on it', async () => {
    const row = await serverDB.query.devices.findFirst({
      where: (table, { eq }) => eq(table.deviceId, 'bob-desktop'),
    });
    const [environment] = await serverDB
      .insert(environments)
      .values({ configuration: {}, name: 'Bob box', userId: ids.bob })
      .returning();
    await serverDB.insert(environmentInstances).values({
      configurationSnapshot: {},
      deviceId: row!.id,
      environmentId: environment.id,
      kind: 'device',
      name: 'Folder',
      workingDirectory: '/home/bob/project',
    });

    await expect(
      admin().removeDevice({ deviceId: 'bob-desktop', ownerId: ids.bob }),
    ).resolves.toEqual({ success: true });
    expect(await serverDB.select().from(environmentInstances)).toEqual([]);
  });

  it('does not disconnect or remove a device bound to a fixed agent', async () => {
    await serverDB.insert(agents).values({
      agencyConfig: {
        boundDeviceId: 'ws-shared',
        executionTarget: 'device',
        executionTargetSelectionPolicy: 'fixed',
      },
      id: 'admin-devices-fixed-agent',
      title: 'Fixed agent',
      userId: ids.bob,
      workspaceId: ws,
    });

    await expect(
      admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(mocks.unenrollWorkspace).not.toHaveBeenCalled();
    expect((await admin().listDevices()).memberTotal).toBe(4);
  });

  it('keeps the workspace row if disconnection fails and the gateway is online or unreadable', async () => {
    mocks.unenrollWorkspace.mockResolvedValue({ success: false });
    await expect(
      admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    mocks.readDeviceList.mockResolvedValue({ ok: false, reason: 'GATEWAY_UNREACHABLE' });
    await expect(
      admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(
      await serverDB.query.devices.findFirst({
        where: (table, { eq }) => eq(table.deviceId, 'ws-shared'),
      }),
    ).toBeTruthy();
  });

  it('removes an offline workspace registration after a failed disconnection', async () => {
    mocks.unenrollWorkspace.mockResolvedValue({ success: false });
    mocks.readDeviceList.mockResolvedValue(readable([]));
    await expect(admin().removeDevice({ deviceId: 'ws-shared', workspaceId: ws })).resolves.toEqual(
      { success: true },
    );
    expect((await admin().listDevices()).memberTotal).toBe(3);
  });

  it('reports a removed managed workspace registration without a handshake', async () => {
    await serverDB.insert(devices).values({
      deviceId: 'managed-workspace',
      identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE,
      userId: ids.bob,
      workspaceId: ws,
    });
    await admin().removeDevice({ deviceId: 'managed-workspace', workspaceId: ws });
    expect(mocks.unenrollWorkspace).not.toHaveBeenCalled();
    expect(mocks.onManagedDeviceRemoved).toHaveBeenCalledWith({
      deviceId: 'managed-workspace',
      userId: ids.bob,
      workspaceId: ws,
    });
  });

  it('reports a removed managed personal registration', async () => {
    await serverDB.insert(devices).values({
      deviceId: 'managed-1',
      identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE,
      userId: ids.bob,
    });
    await admin().removeDevice({ deviceId: 'managed-1', ownerId: ids.bob });
    expect(mocks.onManagedDeviceRemoved).toHaveBeenCalledWith({
      deviceId: 'managed-1',
      userId: ids.bob,
    });
  });
});
