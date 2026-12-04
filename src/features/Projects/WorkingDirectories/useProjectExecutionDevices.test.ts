/**
 * @vitest-environment happy-dom
 */
import type { DeviceListItem } from '@lobechat/types';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useProjectExecutionDevices } from './useProjectExecutionDevices';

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

describe('useProjectExecutionDevices', () => {
  // T-225: the execution-environment page read the scope-wide list, so in
  // personal space a folder on a machine shared to one of the caller's
  // workspaces had no device row: the card fell back to the raw device id and
  // said "offline". The project's own pool carries the row.
  it('resolves a folder on a machine its workspace shared with it', () => {
    const shared = device({
      deviceId: 'device_shared',
      friendlyName: 'Shared Mac',
      scope: 'workspace',
      visibility: 'public',
    });
    state.aggregateDevices = [shared];
    state.scopeDevices = [device({ deviceId: 'device_own', friendlyName: 'My Laptop' })];

    const { result } = renderHook(() => useProjectExecutionDevices());

    expect(result.current.deviceFor('device_shared')?.friendlyName).toBe('Shared Mac');
    // A personal project reads the aggregate; a workspace project does not pay
    // for it, so the scope branch is what has to be on.
    expect(state.aggregateEnabled).toBe(true);
  });

  // A workspace project's runs execute under the workspace identity: another
  // workspace's rows are unreachable, so it keeps its own list.
  it('keeps a workspace project on its own workspace list', () => {
    state.workspaceId = 'workspace-1';
    state.scopeDevices = [device({ deviceId: 'ws_row', friendlyName: 'Workspace box' })];
    state.aggregateDevices = [device({ deviceId: 'elsewhere', friendlyName: 'Elsewhere' })];

    const { result } = renderHook(() => useProjectExecutionDevices());

    expect(result.current.deviceFor('ws_row')?.friendlyName).toBe('Workspace box');
    expect(result.current.deviceFor('elsewhere')).toBeUndefined();
    expect(state.aggregateEnabled).toBe(false);
  });
});
