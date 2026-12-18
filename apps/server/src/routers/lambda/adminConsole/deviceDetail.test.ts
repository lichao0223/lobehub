// @vitest-environment node
import { type DeviceMetricSample, MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { devices, users, workspaces } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { resolveAdminDevice } from './deviceDetail';
import { adminConsoleRouter } from './index';

const mocks = vi.hoisted(() => {
  class TopicModel {
    static instances: TopicModel[] = [];

    constructor(
      public db: unknown,
      public userId: string,
      public workspaceId?: string,
    ) {
      TopicModel.instances.push(this);
    }

    findRunInitiators = vi.fn(async () => new Map<string, string>());

    queryTopics = vi.fn(async () => []);
  }

  return {
    TopicModel,
    checkAppUpdate: vi.fn(),
    checkCliUpdate: vi.fn(),
    closeTerminal: vi.fn(),
    createTerminalSession: vi.fn(),
    executeToolCall: vi.fn(),
    getAppUpdateState: vi.fn(),
    getCliUpdateState: vi.fn(),
    installAppUpdate: vi.fn(),
    recordDeviceOperation: vi.fn(async () => {}),
    restartCli: vi.fn(),
    getDisplayInfoByIds: vi.fn(async () => []),
    getLocalFilePreview: vi.fn(),
    listProjectDirectory: vi.fn(),
    loadDeviceBoundAgents: vi.fn(async () => []),
    queryDeviceMetrics: vi.fn<() => Promise<DeviceMetricSample[]>>(async () => []),
    queryDeviceSystemInfo: vi.fn(),
    readTerminal: vi.fn(),
    resizeTerminal: vi.fn(),
    searchProjectFiles: vi.fn(),
    statPath: vi.fn(),
    writeTerminal: vi.fn(),
    getServerDB: vi.fn(),
  };
});

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));
vi.mock('@/database/models/topic', () => ({ TopicModel: mocks.TopicModel }));
vi.mock('@/database/models/user', () => ({
  UserModel: { getDisplayInfoByIds: mocks.getDisplayInfoByIds },
}));
vi.mock('../deviceBoundAgents', () => ({
  loadDeviceBoundAgents: mocks.loadDeviceBoundAgents,
}));
// The gateway is the only seam that talks to a device; everything else in the
// admin router stays real so the import graph matches production.
vi.mock('@/server/services/deviceGateway', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deviceGateway: {
    checkAppUpdate: mocks.checkAppUpdate,
    checkCliUpdate: mocks.checkCliUpdate,
    closeTerminal: mocks.closeTerminal,
    createTerminalSession: mocks.createTerminalSession,
    executeToolCall: mocks.executeToolCall,
    getAppUpdateState: mocks.getAppUpdateState,
    getCliUpdateState: mocks.getCliUpdateState,
    getLocalFilePreview: mocks.getLocalFilePreview,
    installAppUpdate: mocks.installAppUpdate,
    listProjectDirectory: mocks.listProjectDirectory,
    queryDeviceMetrics: mocks.queryDeviceMetrics,
    queryDeviceSystemInfo: mocks.queryDeviceSystemInfo,
    readTerminal: mocks.readTerminal,
    resizeTerminal: mocks.resizeTerminal,
    restartCli: mocks.restartCli,
    searchProjectFiles: mocks.searchProjectFiles,
    statPath: mocks.statPath,
    writeTerminal: mocks.writeTerminal,
  },
}));

// Console writes are audited explicitly (they never pass the device router's
// middleware), so the recorder is the seam that proves the wiring.
vi.mock('@/business/server/deviceOperationAudit', () => ({
  recordDeviceOperation: mocks.recordDeviceOperation,
}));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = {
  admin: 'admin-detail-admin',
  alice: 'admin-detail-alice',
  bob: 'admin-detail-bob',
};

const ws1 = 'admin-detail-ws1';

const caller = (userId: string = ids.admin) => adminConsoleRouter.createCaller({ userId } as never);

beforeEach(async () => {
  mocks.TopicModel.instances = [];
  mocks.checkAppUpdate.mockReset();
  mocks.checkCliUpdate.mockReset();
  mocks.closeTerminal.mockReset();
  mocks.createTerminalSession.mockReset();
  mocks.executeToolCall.mockReset();
  mocks.getAppUpdateState.mockReset();
  mocks.getCliUpdateState.mockReset();
  mocks.installAppUpdate.mockReset();
  mocks.recordDeviceOperation.mockReset().mockResolvedValue(undefined);
  mocks.restartCli.mockReset();
  mocks.getDisplayInfoByIds.mockReset().mockResolvedValue([]);
  mocks.getLocalFilePreview.mockReset();
  mocks.listProjectDirectory.mockReset();
  mocks.loadDeviceBoundAgents.mockReset().mockResolvedValue([]);
  mocks.queryDeviceMetrics.mockReset().mockResolvedValue([]);
  mocks.queryDeviceSystemInfo.mockReset().mockResolvedValue(undefined);
  mocks.readTerminal.mockReset();
  mocks.resizeTerminal.mockReset();
  mocks.searchProjectFiles.mockReset();
  mocks.statPath.mockReset();
  mocks.writeTerminal.mockReset();
  mocks.getServerDB.mockResolvedValue(serverDB);

  await serverDB.delete(users);
  await serverDB.insert(users).values([
    { email: 'admin@example.com', id: ids.admin, role: 'admin', username: 'admin' },
    { email: 'alice@example.com', id: ids.alice, username: 'alice' },
    { email: 'bob@example.com', id: ids.bob, username: 'bob' },
  ]);
  await serverDB.insert(workspaces).values({
    id: ws1,
    name: 'Alpha Team',
    primaryOwnerId: ids.alice,
    slug: 'alpha-team',
  });

  await serverDB.insert(devices).values([
    {
      defaultCwd: '/Users/alice/projects',
      deviceId: 'alice-laptop',
      hostname: 'alice-mac.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      platform: 'darwin',
      userId: ids.alice,
      workingDirs: [{ path: '/Users/alice/work' }],
    },
    {
      deviceId: 'bob-laptop',
      hostname: 'bob-win.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      platform: 'win32',
      userId: ids.bob,
    },
    {
      // Workspace enrollment: the row's identity is (workspaceId, deviceId)
      // and its owner column names the member who enrolled the machine.
      deviceId: 'ws-machine',
      hostname: 'team-linux.local',
      identitySource: 'machine-id',
      lastSeenAt: new Date(),
      platform: 'linux',
      userId: ids.alice,
      visibility: 'public',
      workspaceId: ws1,
    },
    {
      // Managed cloud devices have no gateway principal to ask.
      deviceId: 'managed-one',
      hostname: 'cloud-one',
      identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE,
      lastSeenAt: new Date(),
      platform: 'linux',
      userId: ids.alice,
    },
  ]);
});

describe('admin device detail — row identity vs read principal', () => {
  it('returns the owner’s working directories for a personal row', async () => {
    const result = await caller().getDeviceWorkingDirs({
      deviceId: 'alice-laptop',
      ownerId: ids.alice,
    });

    expect(result).toEqual({
      defaultCwd: '/Users/alice/projects',
      workingDirs: [{ path: '/Users/alice/work' }],
    });
  });

  it('refuses a personal row addressed with the wrong owner', async () => {
    await expect(
      caller().getDeviceWorkingDirs({ deviceId: 'alice-laptop', ownerId: ids.bob }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'DEVICE_NOT_FOUND' });
  });

  it('ignores a client-supplied ownerId on a workspace row and reads as the row owner', async () => {
    mocks.executeToolCall.mockResolvedValue({
      content: JSON.stringify({ agents: { 'claude-code': { available: true } } }),
      success: true,
    });

    const result = await caller().getDeviceAgents({
      deviceId: 'ws-machine',
      // A malicious / stale client claims the personal owner instead.
      ownerId: ids.bob,
      workspaceId: ws1,
    });

    expect(result.agents).toEqual({ 'claude-code': { available: true } });
    expect(mocks.executeToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'ws-machine', userId: ids.alice, workspaceId: ws1 }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('resolves activity under the owner’s principal, not the administrator’s', async () => {
    const result = await caller().getDeviceActivity({ deviceId: 'ws-machine', workspaceId: ws1 });

    expect(result).toEqual({ agents: [], runningTopics: [] });
    const topicModel = mocks.TopicModel.instances.at(-1);
    expect(topicModel).toMatchObject({ userId: ids.alice, workspaceId: ws1 });
    expect(mocks.loadDeviceBoundAgents).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'ws-machine',
        userId: ids.alice,
        workspaceId: ws1,
      }),
    );
  });
});

describe('admin device detail — managed cloud devices', () => {
  it('rejects gateway-backed reads for a managed device', async () => {
    await expect(
      caller().getDeviceOverview({ deviceId: 'managed-one', ownerId: ids.alice }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: 'MANAGED_DEVICE_UNSUPPORTED' });

    await expect(
      caller().getDeviceAgents({ deviceId: 'managed-one', ownerId: ids.alice }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });

  it('still serves database-only reads for a managed device', async () => {
    const result = await caller().getDeviceWorkingDirs({
      deviceId: 'managed-one',
      ownerId: ids.alice,
    });

    expect(result).toEqual({ defaultCwd: null, workingDirs: [] });
  });
});

describe('admin device detail — degradation', () => {
  it('answers an offline overview without throwing', async () => {
    mocks.queryDeviceSystemInfo.mockResolvedValue(undefined);
    mocks.queryDeviceMetrics.mockResolvedValue([]);

    const result = await caller().getDeviceOverview({
      deviceId: 'alice-laptop',
      ownerId: ids.alice,
    });

    expect(result.systemInfo).toBeNull();
    expect(result.metrics.points).toEqual([]);
    expect(mocks.queryDeviceSystemInfo).toHaveBeenCalledWith(ids.alice, 'alice-laptop', undefined);
    // A personal row's metrics live under its owner, unchanged.
    expect(mocks.queryDeviceMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ userId: ids.alice, workspaceId: undefined }),
    );
  });

  // Regression (T-195): the workspace entry of a machine showed no CPU / memory /
  // load at all, because metrics were read as the row's owner. A workspace
  // connection reports on its workspace hub, whose user id is empty — the same
  // rule the personal page follows (`deviceMetric.getSeries`).
  it('reads a workspace row’s metrics on the workspace hub, not as the owner', async () => {
    const now = Date.now();
    mocks.queryDeviceMetrics.mockResolvedValue([
      {
        connected: true,
        cpuCount: 16,
        cpuPercent: 31,
        diskTotalBytes: 1000,
        diskUsedBytes: 500,
        load1: 1,
        load15: 1,
        load5: 1,
        memoryTotalBytes: 200,
        memoryUsedBytes: 100,
        observedAt: now - 60_000,
      },
    ]);

    const result = await caller().getDeviceOverview({ deviceId: 'ws-machine', workspaceId: ws1 });

    expect(mocks.queryDeviceMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'ws-machine', userId: '', workspaceId: ws1 }),
    );
    expect(result.metrics.points).toHaveLength(1);
    expect(result.metrics.cpuCount).toBe(16);
    // System info stays an owner RPC: only the metric storage is hub-keyed.
    expect(mocks.queryDeviceSystemInfo).toHaveBeenCalledWith(ids.alice, 'ws-machine', ws1);
  });

  it('returns null for a file read when the device does not answer', async () => {
    mocks.listProjectDirectory.mockResolvedValue(undefined);
    mocks.statPath.mockResolvedValue(undefined);

    await expect(
      caller().listProjectDirectory({
        deviceId: 'alice-laptop',
        ownerId: ids.alice,
        relativePath: 'src',
        root: '/Users/alice/projects',
      }),
    ).resolves.toBeNull();
    await expect(
      caller().statPath({ deviceId: 'alice-laptop', ownerId: ids.alice, path: '/tmp' }),
    ).resolves.toBeNull();
  });

  it('opens a terminal as the device owner, not as the admin', async () => {
    mocks.createTerminalSession.mockResolvedValue({ id: 'session-1' });

    await expect(
      caller().createTerminalSession({
        cols: 120,
        deviceId: 'alice-laptop',
        ownerId: ids.alice,
        rows: 30,
      }),
    ).resolves.toMatchObject({ id: 'session-1' });

    expect(mocks.createTerminalSession).toHaveBeenCalledWith(
      expect.objectContaining({
        cols: 120,
        deviceId: 'alice-laptop',
        rows: 30,
        userId: ids.alice,
      }),
    );
  });

  it('closes a terminal session as the owner, not as the admin', async () => {
    mocks.closeTerminal.mockResolvedValue({});

    await caller().closeTerminal({
      client: 'desktop',
      deviceId: 'alice-laptop',
      id: 'session-1',
      ownerId: ids.alice,
    });

    expect(mocks.closeTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        client: 'desktop',
        deviceId: 'alice-laptop',
        id: 'session-1',
        userId: ids.alice,
      }),
    );
  });

  it('rejects a non-admin closing a terminal', async () => {
    await expect(
      caller(ids.alice).closeTerminal({
        deviceId: 'alice-laptop',
        id: 'session-1',
        ownerId: ids.alice,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'ADMIN_REQUIRED' });
    expect(mocks.closeTerminal).not.toHaveBeenCalled();
  });

  it('surfaces a terminal failure as BAD_GATEWAY with the device’s reason', async () => {
    mocks.readTerminal.mockRejectedValue(new Error('DEVICE_OFFLINE'));

    await expect(
      caller().readTerminal({
        cursor: 0,
        deviceId: 'alice-laptop',
        id: 'session-1',
        ownerId: ids.alice,
      }),
    ).rejects.toMatchObject({ code: 'BAD_GATEWAY', message: 'DEVICE_OFFLINE' });
  });

  it('roots a file preview at the device’s default working directory', async () => {
    mocks.getLocalFilePreview.mockResolvedValue({ success: false });

    await caller().getLocalFilePreview({
      deviceId: 'alice-laptop',
      ownerId: ids.alice,
      path: '/Users/alice/projects/README.md',
    });

    expect(mocks.getLocalFilePreview).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'alice-laptop',
        userId: ids.alice,
        workingDirectory: '/Users/alice/projects',
      }),
    );
  });
});

describe('admin device detail — remote app / CLI update (owner relay)', () => {
  const personal = { deviceId: 'alice-laptop', ownerId: ids.alice };
  const workspaceMachine = { deviceId: 'ws-machine', workspaceId: ws1 };

  it('reads the app update state as the device owner, not as the administrator', async () => {
    mocks.getAppUpdateState.mockResolvedValue({
      state: { currentVersion: '1.4.0', stage: 'idle' },
      status: 'ok',
    });

    await expect(caller().getDeviceAppUpdateState(personal)).resolves.toMatchObject({
      status: 'ok',
    });

    expect(mocks.getAppUpdateState).toHaveBeenCalledWith({
      deviceId: 'alice-laptop',
      userId: ids.alice,
      workspaceId: undefined,
    });
  });

  it('passes an offline device’s answer through instead of failing the console', async () => {
    mocks.getAppUpdateState.mockResolvedValue({
      message: 'DEVICE_OFFLINE',
      status: 'unavailable',
    });
    mocks.getCliUpdateState.mockResolvedValue({
      message: 'Gateway timeout',
      status: 'unavailable',
    });

    await expect(caller().getDeviceAppUpdateState(personal)).resolves.toEqual({
      message: 'DEVICE_OFFLINE',
      status: 'unavailable',
    });
    await expect(caller().getDeviceCliUpdateState(personal)).resolves.toEqual({
      message: 'Gateway timeout',
      status: 'unavailable',
    });
  });

  it('relays a workspace enrollment as its owner AND its workspace', async () => {
    mocks.checkCliUpdate.mockResolvedValue({
      state: { activeTasks: 0, currentVersion: '2.0.0', instanceId: 'i-1', supported: true },
      status: 'ok',
    });

    await caller().checkDeviceCliUpdate(workspaceMachine);

    expect(mocks.checkCliUpdate).toHaveBeenCalledWith({
      deviceId: 'ws-machine',
      userId: ids.alice,
      workspaceId: ws1,
    });
  });

  it('installs an app update for the owner and audits the write as the admin', async () => {
    mocks.installAppUpdate.mockResolvedValue({ status: 'ok', targetVersion: '1.5.0' });

    await expect(caller().installDeviceAppUpdate(personal)).resolves.toEqual({
      status: 'ok',
      targetVersion: '1.5.0',
    });

    expect(mocks.installAppUpdate).toHaveBeenCalledWith({
      deviceId: 'alice-laptop',
      userId: ids.alice,
      workspaceId: undefined,
    });
    await vi.waitFor(() =>
      expect(mocks.recordDeviceOperation).toHaveBeenCalledWith({
        deviceId: 'alice-laptop',
        input: personal,
        operation: 'adminConsole.installDeviceAppUpdate',
        userId: ids.admin,
      }),
    );
  });

  it('restarts the owner’s CLI with the device’s idempotency key and audits it', async () => {
    mocks.restartCli.mockResolvedValue({
      state: { activeTasks: 0, currentVersion: '2.1.0', instanceId: 'i-2', supported: true },
      status: 'ok',
    });

    const requestId = '6f5f4a3e-1b2c-4d5e-8f90-0123456789ab';

    await caller().restartDeviceCli({ ...workspaceMachine, requestId, update: true });

    expect(mocks.restartCli).toHaveBeenCalledWith({
      deviceId: 'ws-machine',
      requestId,
      update: true,
      userId: ids.alice,
      workspaceId: ws1,
    });
    await vi.waitFor(() =>
      expect(mocks.recordDeviceOperation).toHaveBeenCalledWith({
        deviceId: 'ws-machine',
        input: { ...workspaceMachine, requestId, update: true },
        operation: 'adminConsole.restartDeviceCli',
        userId: ids.admin,
        workspaceId: ws1,
      }),
    );
  });

  it('records nothing when the device never accepted the write', async () => {
    mocks.installAppUpdate.mockResolvedValue({ message: 'DEVICE_OFFLINE', status: 'unavailable' });

    await expect(caller().installDeviceAppUpdate(personal)).resolves.toEqual({
      message: 'DEVICE_OFFLINE',
      status: 'unavailable',
    });
    // Scheduled after the response; give it a tick before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mocks.recordDeviceOperation).not.toHaveBeenCalled();
  });

  it('refuses every one of these procedures to a non-admin caller', async () => {
    const requestId = '6f5f4a3e-1b2c-4d5e-8f90-0123456789ab';
    const asBob = caller(ids.bob);

    const calls: (() => Promise<unknown>)[] = [
      () => asBob.getDeviceAppUpdateState(personal),
      () => asBob.checkDeviceAppUpdate(personal),
      () => asBob.installDeviceAppUpdate(personal),
      () => asBob.getDeviceCliUpdateState(personal),
      () => asBob.checkDeviceCliUpdate(personal),
      () => asBob.restartDeviceCli({ ...personal, requestId, update: false }),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'ADMIN_REQUIRED' });
    }
    expect(mocks.getAppUpdateState).not.toHaveBeenCalled();
    expect(mocks.restartCli).not.toHaveBeenCalled();
    expect(mocks.recordDeviceOperation).not.toHaveBeenCalled();
  });

  it('rejects a managed cloud device with 412 before touching the gateway', async () => {
    await expect(
      caller().getDeviceAppUpdateState({ deviceId: 'managed-one', ownerId: ids.alice }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: 'MANAGED_DEVICE_UNSUPPORTED' });

    await expect(
      caller().restartDeviceCli({
        deviceId: 'managed-one',
        ownerId: ids.alice,
        requestId: '6f5f4a3e-1b2c-4d5e-8f90-0123456789ab',
        update: true,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    expect(mocks.getAppUpdateState).not.toHaveBeenCalled();
    expect(mocks.restartCli).not.toHaveBeenCalled();
  });

  it('answers 404 DEVICE_NOT_FOUND for an address that names no row', async () => {
    await expect(
      caller().getDeviceAppUpdateState({ deviceId: 'ghost-machine', ownerId: ids.alice }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'DEVICE_NOT_FOUND' });
  });

  it('answers 404 DEVICE_OWNER_UNKNOWN when the row has no owner to act for', async () => {
    const orphan = {
      owner: { avatar: null, fullName: null, userId: '', username: null },
      workspace: null,
    };

    await expect(
      resolveAdminDevice(
        { adminModel: { getDevice: async () => orphan as never } },
        { deviceId: 'orphan-laptop', ownerId: null, workspaceId: null },
        { live: true },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'DEVICE_OWNER_UNKNOWN' });
  });
});
