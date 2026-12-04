/**
 * @vitest-environment happy-dom
 */
import type { DeviceListItem } from '@lobechat/types';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useProjectDeviceList, useScopedDeviceList } from './useScopedDeviceList';

const state = vi.hoisted(() => ({
  aggregateDevices: [] as DeviceListItem[],
  aggregateEnabled: undefined as boolean | undefined,
  scopeDevices: [] as DeviceListItem[],
  workspaceId: null as null | string,
}));

const device = (overrides: Partial<DeviceListItem>): DeviceListItem =>
  ({
    channels: [],
    defaultCwd: null,
    deviceId: 'device',
    enroller: null,
    friendlyName: null,
    hostname: null,
    identitySource: null,
    lastSeen: '',
    online: true,
    platform: null,
    registered: true,
    scope: 'personal',
    visibility: null,
    workingDirs: [],
    ...overrides,
  }) as DeviceListItem;

const list = (data: DeviceListItem[]) => ({
  data,
  error: undefined,
  isConfirmed: true,
  isLoading: false,
  isValidating: false,
  mutate: vi.fn(),
});

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => state.workspaceId,
}));

vi.mock('@/store/device', () => ({
  useAllWorkspacesDeviceList: (config?: { enabled?: boolean }) => {
    state.aggregateEnabled = config?.enabled;
    return list(state.aggregateDevices);
  },
  useDeviceList: () => list(state.scopeDevices),
}));

beforeEach(() => {
  state.aggregateDevices = [];
  state.aggregateEnabled = undefined;
  state.scopeDevices = [];
  state.workspaceId = null;
});

describe('useScopedDeviceList', () => {
  // T-201: `device.listDevices` returns only the caller's own personal rows in a
  // personal context, so the workspace pool a machine was shared into never
  // reached the agent's environment picker. The cross-workspace aggregate does.
  it('gives a personal agent the workspace machine shared with it', () => {
    const shared = device({ deviceId: 'shared', scope: 'workspace', visibility: 'public' });
    state.aggregateDevices = [shared];

    const { result } = renderHook(() => useScopedDeviceList('personal'));

    expect(result.current.pool).toEqual([shared]);
    // The hook hands the callers the aggregate's own load / error contract, so
    // the panel's confirmed-only pick gating follows the list it actually reads.
    expect(result.current.isConfirmed).toBe(true);
    expect(state.aggregateEnabled).toBe(true);
  });

  it('keeps its own machines first, then the workspace rows', () => {
    const own = device({ deviceId: 'own' });
    const shared = device({ deviceId: 'shared', scope: 'workspace' });
    state.aggregateDevices = [shared, own];

    const { result } = renderHook(() => useScopedDeviceList('personal'));

    expect(result.current.pool.map((d) => d.deviceId)).toEqual(['own', 'shared']);
  });

  // A workspace agent's runs execute under the workspace identity, so another
  // workspace's rows are unreachable for it — and its aggregate stays unfetched.
  it('leaves a workspace agent on its active workspace list', () => {
    const workspaceRow = device({ deviceId: 'ws-row', scope: 'workspace' });
    state.scopeDevices = [workspaceRow];
    state.aggregateDevices = [device({ deviceId: 'elsewhere', scope: 'workspace' })];

    const { result } = renderHook(() => useScopedDeviceList('workspace'));

    expect(result.current.pool).toEqual([workspaceRow]);
    expect(state.aggregateEnabled).toBe(false);
  });
});

describe('useProjectDeviceList', () => {
  // T-223: the project's runner menu and its "add execution environment" picker
  // read the scope-wide list, so in personal space a machine shared to one of
  // the caller's workspaces was missing from both — and the project could never
  // be pointed at a folder there. The project's own scope decides the pool.
  it('gives a personal project the machine its workspace shared with it', () => {
    const shared = device({ deviceId: 'shared', scope: 'workspace', visibility: 'public' });
    state.aggregateDevices = [shared];

    const { result } = renderHook(() => useProjectDeviceList());

    expect(result.current.data).toEqual([shared]);
    expect(state.aggregateEnabled).toBe(true);
  });

  // A workspace project's runs execute under the workspace identity, so it keeps
  // listing its own workspace and never pays for the aggregate.
  it('keeps a workspace project on its own workspace list', () => {
    state.workspaceId = 'workspace-1';
    const workspaceRow = device({ deviceId: 'ws-row', scope: 'workspace' });
    state.scopeDevices = [workspaceRow];
    state.aggregateDevices = [device({ deviceId: 'elsewhere', scope: 'workspace' })];

    const { result } = renderHook(() => useProjectDeviceList());

    expect(result.current.data).toEqual([workspaceRow]);
    expect(state.aggregateEnabled).toBe(false);
  });
});
