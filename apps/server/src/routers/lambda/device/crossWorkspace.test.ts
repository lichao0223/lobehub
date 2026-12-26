// @vitest-environment node
import { and, eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { devices, users, workspaceMembers, workspaces } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { resolveRunWorkspaceId } from '@/server/services/toolExecution/serverRuntimes/resolveWorkspaceScope';

import { deviceRouter } from '.';

// Membership is read through `getServerDB`, so the router runs against a real
// migrated PGlite database: the workspace rows the guard authorizes are the
// same rows the new aggregate list reads.
vi.mock('@/database/core/db-adaptor', async () => {
  const { getTestDB: openTestDB } = await import('@/database/core/getTestDB');
  return { getServerDB: () => openTestDB() };
});

const mocks = vi.hoisted(() => ({
  browseDirectory: vi.fn(),
  isAvailable: vi.fn(),
  queryDeviceList: vi.fn(),
  queryDeviceSystemInfo: vi.fn(),
  recordDeviceOperation: vi.fn(),
}));

vi.mock('@/business/server/deviceOperationAudit', () => ({
  recordDeviceOperation: mocks.recordDeviceOperation,
}));

vi.mock('@/business/server/managedDevice', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  managedDeviceProvider: { isAvailable: mocks.isAvailable },
}));

vi.mock('@/server/services/deviceGateway', () => ({
  deviceGateway: {
    browseDirectory: mocks.browseDirectory,
    queryDeviceList: mocks.queryDeviceList,
    queryDeviceSystemInfo: mocks.queryDeviceSystemInfo,
  },
}));

const ownerId = 'device-owner';
const memberId = 'device-member';
const viewerId = 'device-viewer';
const outsiderId = 'device-outsider';
const lonerId = 'device-loner';

const workspaceA = 'ws-devices-a';
const workspaceB = 'ws-devices-b';
const removedWorkspace = 'ws-devices-removed';

const userIds = [ownerId, memberId, viewerId, outsiderId, lonerId];
const workspaceIds = [workspaceA, workspaceB, removedWorkspace];

// Opened once, outside the hooks: the first call runs every migration, which is
// longer than a Vitest hook timeout.
const serverDB: LobeChatDatabase = await getTestDB();

const cleanup = async () => {
  await serverDB.delete(devices).where(inArray(devices.userId, userIds));
  await serverDB
    .delete(workspaceMembers)
    .where(inArray(workspaceMembers.workspaceId, workspaceIds));
  await serverDB.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
  await serverDB.delete(users).where(inArray(users.id, userIds));
};

beforeEach(async () => {
  mocks.isAvailable.mockResolvedValue(false);
  mocks.queryDeviceList.mockResolvedValue([]);
  mocks.queryDeviceSystemInfo.mockResolvedValue({ hostname: 'test' });
  mocks.browseDirectory.mockResolvedValue(null);
  await cleanup();

  await serverDB
    .insert(users)
    .values(userIds.map((id) => ({ email: `${id}@example.com`, id, username: id })));

  await serverDB.insert(workspaces).values([
    { id: workspaceA, name: 'Devices A', primaryOwnerId: ownerId, slug: 'devices-a' },
    { id: workspaceB, name: 'Devices B', primaryOwnerId: outsiderId, slug: 'devices-b' },
    {
      id: removedWorkspace,
      name: 'Removed Devices',
      primaryOwnerId: outsiderId,
      slug: 'devices-removed',
    },
  ]);

  await serverDB.insert(workspaceMembers).values([
    { role: 'owner', userId: ownerId, workspaceId: workspaceA },
    { role: 'member', userId: memberId, workspaceId: workspaceA },
    { role: 'viewer', userId: viewerId, workspaceId: workspaceA },
    { role: 'owner', userId: outsiderId, workspaceId: workspaceB },
    // The owner belongs to workspace B as a plain member.
    { role: 'member', userId: ownerId, workspaceId: workspaceB },
    // The owner was removed from this workspace — its devices must stay hidden.
    {
      deletedAt: new Date(),
      role: 'member',
      userId: ownerId,
      workspaceId: removedWorkspace,
    },
  ]);

  await serverDB.insert(devices).values([
    // The owner's personal machine, also enrolled in workspace A under the same
    // id: the aggregate list must show ONE card, personal first.
    {
      defaultCwd: '/srv/owner',
      deviceId: 'owner-machine',
      identitySource: 'machine-id',
      userId: ownerId,
      workingDirs: [{ path: '/srv/owner', repoType: 'git' }],
    },
    {
      deviceId: 'owner-machine',
      identitySource: 'machine-id',
      userId: ownerId,
      visibility: 'public',
      workspaceId: workspaceA,
    },
    // Shared from the owner's personal list: the workspace identity is derived,
    // so the link back to the personal card travels as `sharedFromDeviceId`.
    {
      deviceId: 'owner-machine-ws',
      identitySource: 'machine-id',
      sharedFromDeviceId: 'owner-machine',
      userId: ownerId,
      visibility: 'public',
      workspaceId: workspaceA,
    },
    // A public workspace device enrolled by another member.
    {
      deviceId: 'ws-public',
      identitySource: 'machine-id',
      userId: memberId,
      visibility: 'public',
      workspaceId: workspaceA,
    },
    // Another member's private machine: visible to its enroller only.
    {
      deviceId: 'member-private',
      identitySource: 'machine-id',
      userId: memberId,
      visibility: 'private',
      workspaceId: workspaceA,
    },
    // The same id enrolled in two workspaces: one card, two sources.
    {
      deviceId: 'multi-ws',
      identitySource: 'machine-id',
      userId: memberId,
      visibility: 'public',
      workspaceId: workspaceA,
    },
    {
      deviceId: 'multi-ws',
      identitySource: 'machine-id',
      userId: outsiderId,
      visibility: 'public',
      workspaceId: workspaceB,
    },
    {
      deviceId: 'b-public',
      identitySource: 'machine-id',
      userId: outsiderId,
      visibility: 'public',
      workspaceId: workspaceB,
    },
    // Public, but the caller's membership is gone.
    {
      deviceId: 'removed-ws',
      identitySource: 'machine-id',
      userId: ownerId,
      visibility: 'public',
      workspaceId: removedWorkspace,
    },
    { deviceId: 'loner-machine', identitySource: 'machine-id', userId: lonerId },
  ]);
});

const caller = (ctx: Record<string, unknown>) => deviceRouter.createCaller(ctx as never);

describe('device.listAllDevices — personal scope across workspaces', () => {
  it('returns personal rows only when the caller has no workspace', async () => {
    const rows = await caller({ userId: lonerId }).listAllDevices();

    expect(rows.map((row) => row.deviceId)).toEqual(['loner-machine']);
    expect(rows[0]).toMatchObject({ scope: 'personal', sharedWorkspaces: [] });
    expect(rows[0].workspaceId).toBeUndefined();
  });

  it('unions the personal device with every workspace device the caller can see', async () => {
    const rows = await caller({ userId: ownerId }).listAllDevices();
    const byId = new Map(rows.map((row) => [row.deviceId, row]));

    // Personal + workspace A (public) + workspace B (public).
    expect([...byId.keys()].sort()).toEqual([
      'b-public',
      'multi-ws',
      'owner-machine',
      'owner-machine-ws',
      'ws-public',
    ]);
    // Another member's private device stays out of the aggregate list.
    expect(byId.has('member-private')).toBe(false);
    // A removed membership hides its pool.
    expect(byId.has('removed-ws')).toBe(false);
  });

  it('links a shared workspace twin back to the personal device it came from', async () => {
    const rows = await caller({ userId: ownerId }).listAllDevices();
    const twin = rows.find((row) => row.deviceId === 'owner-machine-ws');

    expect(twin).toMatchObject({
      scope: 'workspace',
      sharedFromDeviceId: 'owner-machine',
      sharedFromPersonal: true,
      workspaceId: workspaceA,
    });
    // The personal row itself carries the source workspaces, not the link.
    const personal = rows.find((row) => row.deviceId === 'owner-machine');
    expect(personal?.sharedFromDeviceId).toBeUndefined();
  });

  it('gives a member the shared personal row’s directories on the twin card', async () => {
    const rows = await caller({ userId: memberId }).listAllDevices();
    const twin = rows.find((row) => row.deviceId === 'owner-machine-ws');

    // The owner's personal card is not in the member's list; the machine's
    // directories travel with the share the member can already use.
    expect(twin).toMatchObject({
      defaultCwd: '/srv/owner',
      workingDirs: [{ path: '/srv/owner', repoType: 'git' }],
    });
  });

  it('dedupes a personal row against the same deviceId in a workspace', async () => {
    const rows = await caller({ userId: ownerId }).listAllDevices();
    const matches = rows.filter((row) => row.deviceId === 'owner-machine');

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      scope: 'personal',
      sharedWorkspaces: [{ id: workspaceA, name: 'Devices A' }],
    });
    expect(matches[0].workspaceId).toBeUndefined();
  });

  it('merges one deviceId from several workspaces into sharedWorkspaces', async () => {
    const rows = await caller({ userId: ownerId }).listAllDevices();
    const multi = rows.find((row) => row.deviceId === 'multi-ws');

    expect(multi?.sharedWorkspaces).toEqual([
      { id: workspaceA, name: 'Devices A' },
      { id: workspaceB, name: 'Devices B' },
    ]);
  });

  it('leaves device.listDevices personal semantics untouched', async () => {
    const rows = await caller({ userId: ownerId }).listDevices();

    expect(rows.map((row) => row.deviceId)).toEqual(['owner-machine']);
    expect(rows.every((row) => row.workspaceId === undefined)).toBe(true);
  });
});

describe('personal-context operations on a workspace device', () => {
  it('routes a public device through the owning workspace identity', async () => {
    await caller({ userId: memberId }).getDeviceSystemInfo({ deviceId: 'ws-public' });

    expect(mocks.queryDeviceSystemInfo).toHaveBeenCalledWith(memberId, 'ws-public', workspaceA);
  });

  it('routes the enroller’s own private device and lets them operate it', async () => {
    await caller({ userId: memberId }).browseDirectory({ deviceId: 'member-private' });

    expect(mocks.browseDirectory).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'member-private', workspaceId: workspaceA }),
    );
  });

  it('keeps a personal device on the personal principal', async () => {
    await caller({ userId: ownerId }).getDeviceSystemInfo({ deviceId: 'owner-machine' });

    expect(mocks.queryDeviceSystemInfo).toHaveBeenCalledWith(ownerId, 'owner-machine', undefined);
  });

  it('refuses a viewer’s operation on a public workspace device', async () => {
    await expect(
      caller({ userId: viewerId }).browseDirectory({ deviceId: 'ws-public' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.browseDirectory).not.toHaveBeenCalled();
  });

  it('refuses another member’s private device without revealing it', async () => {
    await expect(
      caller({ userId: ownerId }).getDeviceSystemInfo({ deviceId: 'member-private' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'NOT_A_WORKSPACE_MEMBER' });
  });

  it('refuses a device of a workspace the caller was removed from', async () => {
    await expect(
      caller({ userId: ownerId }).getDeviceSystemInfo({ deviceId: 'removed-ws' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'NOT_A_WORKSPACE_MEMBER' });
  });

  it('refuses a non-member’s operation on a workspace device', async () => {
    await expect(
      caller({ userId: outsiderId }).getDeviceSystemInfo({ deviceId: 'ws-public' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'NOT_A_WORKSPACE_MEMBER' });
  });

  it('still lets a caller register a machine enrolled privately by someone else', async () => {
    await caller({ userId: outsiderId }).register({
      deviceId: 'member-private',
      identitySource: 'machine-id',
    });

    const [row] = await serverDB.query.devices.findMany({
      where: and(eq(devices.userId, outsiderId), eq(devices.deviceId, 'member-private')),
    });
    expect(row).toMatchObject({ deviceId: 'member-private', workspaceId: null });
  });
});

describe('run routing to a workspace device from personal content', () => {
  const base = { serverDB, userId: ownerId };

  it('addresses the device’s workspace instead of the empty content scope', async () => {
    await expect(
      resolveRunWorkspaceId({
        ...base,
        activeDeviceScope: 'workspace',
        activeDeviceWorkspaceId: workspaceA,
      }),
    ).resolves.toBe(workspaceA);
  });

  it('keeps a personal device on the personal pool', async () => {
    await expect(
      resolveRunWorkspaceId({ ...base, activeDeviceScope: 'personal' }),
    ).resolves.toBeUndefined();
  });

  it('keeps a workspace run on its content workspace when the device has none', async () => {
    await expect(
      resolveRunWorkspaceId({ ...base, activeDeviceScope: 'workspace', workspaceId: workspaceB }),
    ).resolves.toBe(workspaceB);
  });
});
