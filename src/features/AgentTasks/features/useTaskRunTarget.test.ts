import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTaskDeviceLockReason, useTaskRunTarget } from './useTaskRunTarget';

const DEVICE_AGENT_BOUND = 'device-agent-bound';
const DEVICE_TASK_PIN = 'device-task-pin';

const PERSONAL_DEVICE = { deviceId: 'device-personal', scope: 'personal' } as const;
const WORKSPACE_DEVICE = {
  deviceId: 'device-workspace',
  scope: 'workspace',
  visibility: 'public',
} as const;
/** A machine shared to one of the caller's workspaces, seen from a personal project. */
const SHARED_DEVICE = {
  deviceId: 'device-shared',
  friendlyName: 'tellhowsoft',
  platform: 'linux',
  scope: 'workspace',
  visibility: 'public',
} as const;

const mocks = vi.hoisted(() => ({
  activeWorkspaceId: null as null | string,
  /** The personal-scope aggregate (cross-workspace) rows, `device.listAllDevices`. */
  aggregateDevices: [] as {
    deviceId: string;
    friendlyName?: string;
    platform?: string;
    scope?: string;
    visibility?: string;
  }[],
  aggregateEnabled: undefined as boolean | undefined,
  agency: {
    agencyConfig: {} as Record<string, unknown>,
    canSelectExecutionTarget: true,
    isPreferenceLoading: false,
    workspaceScoped: false,
  },
  /**
   * What the hook resolves when it applies the ACTIVE chat topic's machine
   * binding (no `topicId: null`), standing in for an open conversation bound
   * to a different device than the agent.
   */
  activeTopicAgency: undefined as undefined | { agencyConfig: Record<string, unknown> },
  agentState: { agentMap: {} as Record<string, { workspaceId?: string }> },
  devices: [] as {
    deviceId: string;
    platform?: string;
    scope?: string;
    visibility?: string;
  }[],
  devicesConfirmed: true,
  devicesError: undefined as unknown,
  mutateDevices: vi.fn(),
  electron: { currentDeviceId: undefined as string | undefined, isDesktop: false },
  fetchDirectories: vi.fn(),
  projectDirectories: [] as any[],
}));

vi.mock('@lobechat/const', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get isDesktop() {
      return mocks.electron.isDesktop;
    },
  };
});

vi.mock('@/store/electron', () => ({
  useElectronStore: (selector: (state: unknown) => unknown) =>
    selector({ gatewayDeviceInfo: { deviceId: mocks.electron.currentDeviceId } }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// `useScopedDeviceList` (the scope-aware source the project page already reads)
// imports the same two hooks from the barrel, so both entry points answer with
// the same data — only the SELECTION is under test. The real personal-scope
// aggregate also carries the caller's own machines (`queryVisibleDevicesAcross
// Workspaces` ORs the personal rows in), so the fixture defaults to `devices`
// and a case that needs a workspace row adds it explicitly.
vi.mock('@/store/device/useDeviceList', () => ({
  useAllWorkspacesDeviceList: (config?: { enabled?: boolean }) => {
    mocks.aggregateEnabled = config?.enabled;
    return {
      data: mocks.aggregateDevices.length > 0 ? mocks.aggregateDevices : mocks.devices,
      error: mocks.devicesError,
      isConfirmed: mocks.devicesConfirmed,
      isLoading: false,
      isValidating: false,
      mutate: mocks.mutateDevices,
    };
  },
  useDeviceList: () => ({
    data: mocks.devices,
    error: mocks.devicesError,
    isConfirmed: mocks.devicesConfirmed,
    isLoading: false,
    isValidating: false,
    mutate: mocks.mutateDevices,
  }),
}));

// The ambient scope the task page sits in. A personal project is viewed outside
// any workspace URL, which is the case the shared-device bug was reported in.
vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => mocks.activeWorkspaceId,
}));

vi.mock('@/hooks/useEffectiveAgencyConfig', () => ({
  useEffectiveAgencyConfig: (_agentId?: string, options: { topicId?: string | null } = {}) =>
    options.topicId === null || !mocks.activeTopicAgency
      ? mocks.agency
      : { ...mocks.agency, ...mocks.activeTopicAgency },
}));

vi.mock('@/helpers/gatewayMode', () => ({
  useIsGatewayModeEnabled: () => false,
}));

vi.mock('@/store/agent', () => ({
  useAgentStore: (selector: (state: unknown) => unknown) =>
    selector({ agentMap: mocks.agentState.agentMap, localAgentWorkingDirectoryMap: {} }),
}));

vi.mock('@/store/agent/selectors', () => ({
  agentByIdSelectors: { isAgentHeterogeneousById: () => () => true },
}));

vi.mock('@/store/projectWorkingDirectory', () => ({
  useProjectDirectories: () => mocks.projectDirectories,
  useProjectDirectoryStore: (selector: (state: unknown) => unknown) =>
    selector({ useFetchDirectories: mocks.fetchDirectories }),
}));

const deviceBoundAgent = {
  boundDeviceId: DEVICE_AGENT_BOUND,
  executionTarget: 'device',
  heterogeneousProvider: { type: 'claude-code' },
};

beforeEach(() => {
  mocks.activeTopicAgency = undefined;
  mocks.activeWorkspaceId = null;
  mocks.aggregateDevices = [];
  mocks.aggregateEnabled = undefined;
  mocks.devicesConfirmed = true;
  mocks.devicesError = undefined;
  mocks.mutateDevices.mockReset();
  mocks.fetchDirectories.mockReset();
  mocks.projectDirectories = [];
  mocks.agency.agencyConfig = {};
  mocks.agency.canSelectExecutionTarget = true;
  mocks.agency.isPreferenceLoading = false;
  mocks.agentState.agentMap = {};
  mocks.devices = [];
  mocks.electron = { currentDeviceId: undefined, isDesktop: false };
});

const AS_CREATOR = { canPinPrivateDevices: true };

describe('useTaskRunTarget', () => {
  // A task's runs never carry the open chat topic's binding, so the machine
  // shown for a task must not follow whatever conversation happens to be active.
  it('keeps the target controls pending while the device list is the stored copy', () => {
    mocks.devices = [PERSONAL_DEVICE];
    mocks.devicesConfirmed = false;

    const { result, rerender } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, AS_CREATOR),
    );

    // A stored row may since have been deleted or unshared: no pin from it yet.
    expect(result.current.isPending).toBe(true);

    mocks.devicesConfirmed = true;
    rerender();

    expect(result.current.isPending).toBe(false);
  });

  it('unlocks with a retry, not a pin, when the unconfirmed device list fails to load', () => {
    mocks.devices = [PERSONAL_DEVICE];
    mocks.devicesConfirmed = false;
    mocks.devicesError = new Error('network down');

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    // Not stuck pending: the chip opens and says why, offering a retry.
    expect(result.current.isPending).toBe(false);
    expect(result.current.devicesFailed).toBe(true);

    result.current.retryDevices();
    expect(mocks.mutateDevices).toHaveBeenCalledTimes(1);
  });

  it('ignores the active chat topic device binding', () => {
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.activeTopicAgency = {
      agencyConfig: { ...deviceBoundAgent, boundDeviceId: 'device-chat-topic' },
    };

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.deviceId).toBe(DEVICE_AGENT_BOUND);
  });

  it('offers the directory control when the machine comes from the AGENT, not the task', () => {
    // The machine the run lands on may be the assignee's own bound device. This
    // used to report `none`, so the task showed a non-interactive hint and had
    // no way to pick a directory even though the runner supports one.
    mocks.agency.agencyConfig = deviceBoundAgent;

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.deviceId).toBe(DEVICE_AGENT_BOUND);
    expect(result.current.directoryKind).toBe('device');
    expect(result.current.pinnedDeviceId).toBeUndefined();
  });

  it('offers the directory control for a local target on this desktop', () => {
    // A `local` run still starts in a path on a machine — this desktop. This
    // used to report `none`, leaving the task with a dead "Follow agent" hint.
    mocks.electron = { currentDeviceId: 'device-this-desktop', isDesktop: true };
    mocks.agency.agencyConfig = {
      executionTarget: 'local',
      heterogeneousProvider: { type: 'claude-code' },
    };

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.inheritedTarget).toBe('local');
    expect(result.current.deviceId).toBe('device-this-desktop');
    expect(result.current.directoryKind).toBe('device');
    expect(result.current.pinnedDeviceId).toBeUndefined();
  });

  it('prefers the bound device for a local target, the machine the server routes to', () => {
    mocks.electron = { currentDeviceId: 'device-this-desktop', isDesktop: true };
    mocks.agency.agencyConfig = {
      boundDeviceId: DEVICE_AGENT_BOUND,
      executionTarget: 'local',
      heterogeneousProvider: { type: 'claude-code' },
    };

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.deviceId).toBe(DEVICE_AGENT_BOUND);
    expect(result.current.directoryKind).toBe('device');
  });

  it('offers no directory control for a workspace agent whose local machine is outside the task pool', () => {
    // A member's personal desktop cannot be resolved by the task's automation or
    // collaborators, so pinning it through a directory pick would strand the task.
    mocks.electron = { currentDeviceId: PERSONAL_DEVICE.deviceId, isDesktop: true };
    mocks.agentState.agentMap = { 'agent-1': { workspaceId: 'ws-1' } };
    mocks.devices = [PERSONAL_DEVICE, WORKSPACE_DEVICE];
    mocks.agency.agencyConfig = {
      executionTarget: 'local',
      heterogeneousProvider: { type: 'claude-code' },
    };

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.deviceId).toBeUndefined();
    expect(result.current.directoryKind).not.toBe('device');
  });

  it('ignores a task pin the run side would drop for a fixed selection policy', () => {
    // `resolveExecutionPlan` clears `requestedDeviceId` when the policy is
    // fixed, so showing that pin would name a machine the run never reaches —
    // and would offer that machine's paths, which still reach the topic.
    mocks.agency.agencyConfig = {
      executionTarget: 'sandbox',
      heterogeneousProvider: { type: 'claude-code' },
    };
    mocks.agency.canSelectExecutionTarget = false;

    const { result } = renderHook(() => useTaskRunTarget('agent-1', DEVICE_TASK_PIN, AS_CREATOR));

    expect(result.current.pinnedDeviceId).toBeUndefined();
    expect(result.current.isDeviceTarget).toBe(false);
    expect(result.current.deviceId).not.toBe(DEVICE_TASK_PIN);
    expect(result.current.directoryKind).not.toBe('device');
  });

  it('falls back to the agent device when a pin is dropped by a fixed policy', () => {
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.agency.canSelectExecutionTarget = false;

    const { result } = renderHook(() => useTaskRunTarget('agent-1', DEVICE_TASK_PIN, AS_CREATOR));

    expect(result.current.pinnedDeviceId).toBeUndefined();
    expect(result.current.deviceId).toBe(DEVICE_AGENT_BOUND);
  });

  it('honours a task pin when the policy allows selection', () => {
    mocks.agency.agencyConfig = {
      executionTarget: 'sandbox',
      heterogeneousProvider: { type: 'claude-code' },
    };

    const { result } = renderHook(() => useTaskRunTarget('agent-1', DEVICE_TASK_PIN, AS_CREATOR));

    expect(result.current.pinnedDeviceId).toBe(DEVICE_TASK_PIN);
    expect(result.current.isDeviceTarget).toBe(true);
    expect(result.current.effectiveTarget).toBe('device');
    expect(result.current.deviceId).toBe(DEVICE_TASK_PIN);
    expect(result.current.directoryKind).toBe('device');
  });

  it('offers a workspace agent only the workspace pool', () => {
    // A deviceId carries the identity it was enrolled under, so a personal
    // machine is not resolvable by a workspace agent's run — and a Task's
    // scheduled runs use the workspace principal, not the member looking at it.
    // The pin itself still stands (the run routes to it), which is why the chip
    // has to render it as a device rather than silently falling back.
    mocks.agentState.agentMap = { 'agent-1': { workspaceId: 'ws-1' } };
    mocks.devices = [PERSONAL_DEVICE, WORKSPACE_DEVICE];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', PERSONAL_DEVICE.deviceId, AS_CREATOR),
    );

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      WORKSPACE_DEVICE.deviceId,
    ]);
    expect(result.current.pinnedDeviceId).toBe(PERSONAL_DEVICE.deviceId);
  });

  it('offers a collaborator on someone else’s task only public workspace devices', () => {
    // Scheduled runs execute as the task's creator, who cannot resolve a
    // collaborator's private workspace device.
    mocks.agentState.agentMap = { 'agent-1': { workspaceId: 'ws-1' } };
    mocks.devices = [
      { deviceId: 'device-private', scope: 'workspace', visibility: 'private' },
      WORKSPACE_DEVICE,
    ];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { canPinPrivateDevices: false }),
    );

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      WORKSPACE_DEVICE.deviceId,
    ]);
  });

  it('offers the task creator their own private devices with the public pool', () => {
    // A device list only carries the caller's own private rows, and a Task's
    // runs execute as its creator, who resolves the machine they enrolled.
    mocks.agentState.agentMap = { 'agent-1': { workspaceId: 'ws-1' } };
    mocks.devices = [
      { deviceId: 'device-private', scope: 'workspace', visibility: 'private' },
      WORKSPACE_DEVICE,
    ];

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      'device-private',
      WORKSPACE_DEVICE.deviceId,
    ]);
  });

  // A personal agent's runs may reach a machine its workspace shared with it —
  // the server resolves the device's own workspace — so the pool is its own
  // machines first, then the workspace rows (`devicePoolForAgent`). Those rows
  // only exist in the personal-scope aggregate.
  it('offers an agent outside a workspace its own machines, then the workspace pool', () => {
    mocks.aggregateDevices = [PERSONAL_DEVICE, WORKSPACE_DEVICE];

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      PERSONAL_DEVICE.deviceId,
      WORKSPACE_DEVICE.deviceId,
    ]);
  });

  // T-238: in a PERSONAL project the task chip showed "未知设备 / Agent 默认" and
  // never listed the machine a workspace had shared with the caller — the hook
  // read `useDeviceList()`, whose personal scope returns only the caller's own
  // personal rows. The run itself works (the server resolves the device's own
  // workspace), so the picker must read the same aggregate the project page does.
  it('lists and labels a machine shared to a workspace from a personal project', () => {
    mocks.agency.agencyConfig = {
      boundDeviceId: SHARED_DEVICE.deviceId,
      executionTarget: 'device',
      heterogeneousProvider: { type: 'claude-code' },
    };
    // The personal scope's own list has none of it...
    mocks.devices = [];
    // ...the cross-workspace aggregate does.
    mocks.aggregateDevices = [SHARED_DEVICE];

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      SHARED_DEVICE.deviceId,
    ]);
    // The chip's fallback text, not the device's name, on the pre-fix code.
    expect(result.current.inheritedLabel).toBe(SHARED_DEVICE.friendlyName);
    expect(mocks.aggregateEnabled).toBe(true);
  });

  // A task pin on that shared machine is the other half of the report: the chip
  // must render the pinned machine, not "未知设备".
  it('labels a task pinned to a workspace-shared machine from a personal project', () => {
    mocks.agency.agencyConfig = {
      executionTarget: 'sandbox',
      heterogeneousProvider: { type: 'claude-code' },
    };
    mocks.devices = [];
    mocks.aggregateDevices = [SHARED_DEVICE];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', SHARED_DEVICE.deviceId, AS_CREATOR),
    );

    expect(result.current.pinnedDeviceId).toBe(SHARED_DEVICE.deviceId);
    expect(
      result.current.devices?.find((device) => device.deviceId === SHARED_DEVICE.deviceId)
        ?.friendlyName,
    ).toBe(SHARED_DEVICE.friendlyName);
  });

  // A workspace task page stays on the workspace list: another workspace's rows
  // are unreachable for that agent's runs.
  it('keeps a workspace task on the active workspace device list', () => {
    mocks.activeWorkspaceId = 'ws-active';
    mocks.agentState.agentMap = { 'agent-1': { workspaceId: 'ws-active' } };
    mocks.devices = [WORKSPACE_DEVICE];
    mocks.aggregateDevices = [SHARED_DEVICE];

    const { result } = renderHook(() => useTaskRunTarget('agent-1', undefined, AS_CREATOR));

    expect(result.current.devices?.map((device) => device.deviceId)).toEqual([
      WORKSPACE_DEVICE.deviceId,
    ]);
    expect(mocks.aggregateEnabled).toBe(false);
  });
});

describe('the project folder is the last-resort working directory', () => {
  const projectFolder = (overrides: Record<string, unknown> = {}) => ({
    deviceId: DEVICE_AGENT_BOUND,
    isPrimary: false,
    path: '/root/th-vscode',
    permission: 'readWrite',
    platform: 'linux',
    sortOrder: 0,
    ...overrides,
  });

  it('shows the project folder on the followed machine instead of an empty directory', () => {
    // The reported bug: the agent named no folder, the project had
    // `/root/th-vscode` on that very device, and the task showed only the
    // machine — so "follow the agent" looked configured while the run had no cwd.
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.projectDirectories = [projectFolder()];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { ...AS_CREATOR, projectId: 'prj-1' }),
    );

    expect(result.current.inheritedDirectory).toEqual({ path: '/root/th-vscode' });
    expect(result.current.inheritedDirectorySource).toBe('project');
  });

  it('reports no directory when neither the agent nor the project names one', () => {
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.projectDirectories = [projectFolder({ deviceId: 'another-machine' })];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { ...AS_CREATOR, projectId: 'prj-1' }),
    );

    expect(result.current.inheritedDirectory).toBeUndefined();
    expect(result.current.inheritedDirectorySource).toBeUndefined();
  });

  it("prefers the agent's own folder over the project's", () => {
    mocks.agency.agencyConfig = {
      ...deviceBoundAgent,
      workingDirByDevice: { [DEVICE_AGENT_BOUND]: '/root/agent-pick' },
    };
    mocks.projectDirectories = [projectFolder()];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { ...AS_CREATOR, projectId: 'prj-1' }),
    );

    expect(result.current.inheritedDirectory).toEqual({ path: '/root/agent-pick' });
    expect(result.current.inheritedDirectorySource).toBe('agent');
  });

  it('prefers the primary folder, then the stored place', () => {
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.projectDirectories = [
      projectFolder({ path: '/root/second', sortOrder: 2 }),
      projectFolder({ path: '/root/primary', isPrimary: true, sortOrder: 9 }),
      projectFolder({ path: '/root/first', sortOrder: 1 }),
    ];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { ...AS_CREATOR, projectId: 'prj-1' }),
    );

    expect(result.current.inheritedDirectory).toEqual({ path: '/root/primary' });
  });

  it('ignores a read-only folder and a Windows path on a POSIX machine', () => {
    mocks.agency.agencyConfig = deviceBoundAgent;
    mocks.devices = [{ deviceId: DEVICE_AGENT_BOUND, platform: 'linux' }];
    mocks.projectDirectories = [
      projectFolder({ path: '/root/read-only', permission: 'readOnly' }),
      projectFolder({ path: 'D:\\Sourcecode\\JuLink' }),
    ];

    const { result } = renderHook(() =>
      useTaskRunTarget('agent-1', undefined, { ...AS_CREATOR, projectId: 'prj-1' }),
    );

    expect(result.current.inheritedDirectory).toBeUndefined();
  });
});

describe('getTaskDeviceLockReason', () => {
  it('explains a lock caused by the unconfirmed device list as pending, not fixed', () => {
    expect(getTaskDeviceLockReason({ canSelect: true, isPending: true })).toBe('pending');
  });

  it('keeps the fixed reason for an author-fixed policy or a disabled form', () => {
    expect(getTaskDeviceLockReason({ canSelect: false, isPending: true })).toBe('fixed');
    expect(getTaskDeviceLockReason({ canSelect: true, disabled: true, isPending: false })).toBe(
      'fixed',
    );
  });

  it('does not lock a selectable, confirmed target', () => {
    expect(getTaskDeviceLockReason({ canSelect: true, isPending: false })).toBeUndefined();
  });
});
