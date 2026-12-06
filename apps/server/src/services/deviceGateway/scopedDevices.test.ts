import type { LobeChatDatabase } from '@lobechat/database';
import { MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  markSeen: vi.fn(),
  queryDeviceList: vi.fn(),
  queryVisibleDevices: vi.fn(),
  queryWorkspaceDevices: vi.fn(),
}));

vi.mock('@/database/models/device', () => ({
  DeviceModel: vi.fn().mockImplementation(function () {
    return {
      markSeen: mocks.markSeen,
      queryVisibleDevicesAcrossWorkspaces: mocks.queryVisibleDevices,
      queryWorkspaceDevices: mocks.queryWorkspaceDevices,
    };
  }),
}));

vi.mock('./index', () => ({
  deviceGateway: { queryDeviceList: mocks.queryDeviceList },
}));

const { getRunSelectableDevices, getScopedOnlineDevices } = await import('./scopedDevices');

const serverDB = {} as unknown as LobeChatDatabase;
const row = (deviceId: string, workspaceId?: string) => ({
  deviceId,
  id: `row-${deviceId}`,
  friendlyName: null,
  hostname: `${deviceId}-db`,
  lastSeenAt: new Date('2026-09-09T00:00:00.000Z'),
  platform: 'darwin',
  workspaceId: workspaceId ?? null,
});
const live = (deviceId: string) => ({
  channels: [
    { channel: 'desktop', connectedAt: '2026-09-09T01:00:00.000Z', connectionId: 'conn-1' },
  ],
  deviceId,
  hostname: `${deviceId}-live`,
  lastSeen: '2026-09-09T01:00:00.000Z',
  online: true,
  platform: 'darwin',
});

describe('getScopedOnlineDevices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryVisibleDevices.mockResolvedValue([]);
    mocks.queryWorkspaceDevices.mockResolvedValue([]);
    mocks.queryDeviceList.mockResolvedValue([]);
  });

  it('records registered devices the gateway reports online as seen', async () => {
    // Before: lastSeenAt kept the registration time while a session stayed open,
    // so a device that dropped a minute ago read "last connected 2 months ago".
    mocks.queryVisibleDevices.mockResolvedValue([row('online'), row('offline')]);
    mocks.queryDeviceList.mockResolvedValue([live('online')]);

    await getScopedOnlineDevices(serverDB, 'user-1');

    expect(mocks.markSeen).toHaveBeenCalledTimes(1);
    expect(mocks.markSeen).toHaveBeenCalledWith(['row-online'], expect.any(Date), expect.any(Date));
  });

  /**
   * @example A stale workspace socket cannot recreate a device after Unshare removed its row.
   */
  it('keeps registered workspace rows and excludes gateway-only workspace devices', async () => {
    // ROOT CAUSE:
    //
    // Workspace presence used to be authoritative even without a registry row.
    // A process that missed Unshare therefore resurfaced as an executable ghost.
    //
    // Before: registered rows plus every Gateway-only workspace device.
    // After: workspace rows are authoritative; Gateway only supplies liveness.
    mocks.queryWorkspaceDevices.mockResolvedValue([
      row('registered-online'),
      row('registered-offline'),
    ]);
    mocks.queryDeviceList.mockResolvedValue([live('registered-online'), live('gateway-ghost')]);

    const result = await getScopedOnlineDevices(serverDB, 'user-1', 'workspace-1');

    expect(result.map((device) => device.deviceId)).toEqual([
      'registered-online',
      'registered-offline',
    ]);
    expect(result[0]).toMatchObject({ online: true, scope: 'workspace' });
    expect(result[1]).toMatchObject({ online: false, scope: 'workspace' });
  });

  it('marks managed cloud devices so the device tool treats them as always online', async () => {
    mocks.queryVisibleDevices.mockResolvedValue([
      { ...row('cloud-asleep'), identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE },
      { ...row('desktop'), identitySource: 'machine-id' },
    ]);

    const result = await getScopedOnlineDevices(serverDB, 'user-1');

    // `online` stays the live presence routing reads.
    expect(result.find((d) => d.deviceId === 'cloud-asleep')).toMatchObject({
      managed: true,
      online: false,
    });
    expect(result.find((d) => d.deviceId === 'desktop')).not.toHaveProperty('managed');
  });

  /**
   * @example A workspace registry outage cannot turn an unverified socket into an authorized device.
   */
  it('fails closed when workspace registry lookup fails', async () => {
    mocks.queryWorkspaceDevices.mockRejectedValue(new Error('database unavailable'));
    mocks.queryDeviceList.mockResolvedValue([live('gateway-only')]);

    const result = await getScopedOnlineDevices(serverDB, 'user-1', 'workspace-1');

    expect(result).toEqual([]);
  });

  /**
   * @example A personal run may use the workspace devices its caller can see.
   */
  it('lists accessible workspace devices in the personal pool with their principal', async () => {
    mocks.queryVisibleDevices.mockResolvedValue([
      row('personal-device'),
      row('workspace-device', 'workspace-1'),
    ]);
    mocks.queryDeviceList.mockImplementation(async (_userId: string, workspaceId?: string) =>
      workspaceId === 'workspace-1' ? [live('workspace-device')] : [],
    );

    const result = await getScopedOnlineDevices(serverDB, 'user-1');

    expect(result.find((device) => device.deviceId === 'personal-device')).toMatchObject({
      scope: 'personal',
    });
    // Presence comes from the workspace's own gateway pool: the device has no
    // personal connection, so the tagging and the pool must travel together.
    expect(result.find((device) => device.deviceId === 'workspace-device')).toMatchObject({
      online: true,
      scope: 'workspace',
      workspaceId: 'workspace-1',
    });
  });

  /**
   * @example Personal auto-registration remains backward compatible during its short race window.
   */
  it('retains gateway-only personal devices as transient entries', async () => {
    mocks.queryDeviceList.mockResolvedValue([live('personal-transient')]);

    const result = await getScopedOnlineDevices(serverDB, 'user-1');

    expect(result).toEqual([
      expect.objectContaining({
        deviceId: 'personal-transient',
        online: true,
        scope: 'personal',
      }),
    ]);
  });
});

describe('getRunSelectableDevices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryVisibleDevices.mockResolvedValue([]);
    mocks.queryWorkspaceDevices.mockResolvedValue([]);
    mocks.queryDeviceList.mockResolvedValue([]);
  });

  /**
   * @example A workspace run may pick the caller's own machine, but not a workspace device
   * another membership makes visible — the run stays inside one workspace.
   */
  it('adds only the caller own personal devices to a workspace run', async () => {
    mocks.queryDeviceList.mockImplementation(async (_userId: string, workspaceId?: string) =>
      workspaceId ? [live('workspace-device')] : [live('own-personal')],
    );
    mocks.queryWorkspaceDevices.mockResolvedValue([
      { ...row('workspace-device'), sharedFromDeviceId: null },
    ]);
    mocks.queryVisibleDevices.mockResolvedValue([
      row('own-personal'),
      row('workspace-device', 'workspace-1'),
      // Visible through ANOTHER membership, not this run's workspace.
      row('other-workspace-device', 'workspace-2'),
    ]);

    const result = await getRunSelectableDevices(serverDB, 'user-1', 'workspace-1');

    expect(result.map((device) => device.deviceId).sort()).toEqual([
      'own-personal',
      'workspace-device',
    ]);
  });
});
