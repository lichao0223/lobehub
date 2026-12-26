/**
 * @vitest-environment happy-dom
 *
 * The cross-workspace aggregate lives in its own identity-only replica
 * partition: one request per user regardless of the active workspace, and it
 * never overwrites the personal / workspace list that `useDeviceList` serves.
 */
import { randomUUID } from 'node:crypto';

import type { AggregateDeviceListItem, DeviceListItem } from '@lobechat/types';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { createElement, useEffect } from 'react';
import { SWRConfig, useSWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cacheScope } from '@/libs/replica';
import { setScopedMutate } from '@/libs/swr/mutate';
import { deviceService } from '@/services/device';
import { useUserStore } from '@/store/user';

import { initialState } from './initialState';
import { deviceAllDevicesResource } from './projection';
import { deviceSelectors } from './selectors';
import { useDeviceStore } from './store';
import { useAllWorkspacesDeviceList } from './useDeviceList';

vi.mock('@/services/device', () => ({
  deviceService: { listAllDevices: vi.fn(), listDevices: vi.fn() },
}));

const MutateBridge = () => {
  const { mutate } = useSWRConfig();
  useEffect(() => setScopedMutate(mutate), [mutate]);
  return null;
};

const wrapper = ({ children }: PropsWithChildren) =>
  createElement(
    SWRConfig,
    { value: { dedupingInterval: 0, provider: () => new Map() } },
    createElement(MutateBridge),
    children,
  );

const aggregateRow = (
  deviceId: string,
  overrides: Partial<AggregateDeviceListItem> = {},
): AggregateDeviceListItem => ({
  channels: [],
  defaultCwd: null,
  deviceId,
  enroller: null,
  friendlyName: null,
  hostname: null,
  identitySource: null,
  lastSeen: new Date(0).toISOString(),
  online: true,
  platform: null,
  registered: true,
  scope: 'personal',
  sharedWorkspaces: [],
  visibility: null,
  workingDirs: [],
  ...overrides,
});

const device = (deviceId: string): DeviceListItem => ({
  channels: [],
  defaultCwd: null,
  deviceId,
  enroller: null,
  friendlyName: null,
  hostname: null,
  identitySource: null,
  lastSeen: new Date(0).toISOString(),
  online: true,
  platform: null,
  registered: true,
  scope: 'personal',
  visibility: null,
  workingDirs: [],
});

describe('cross-workspace device aggregate', () => {
  let scope = '';

  beforeEach(() => {
    scope = `all-devices-user-${randomUUID()}:personal`;
    vi.spyOn(cacheScope, 'get').mockImplementation(() => scope);
    vi.spyOn(cacheScope, 'use').mockImplementation(() => scope);
    vi.spyOn(cacheScope, 'canPersist').mockReturnValue(true);
    act(() => {
      useDeviceStore.setState(initialState);
      useUserStore.setState({ isSignedIn: true });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('reads one shared workspace device with its source workspaces', async () => {
    vi.mocked(deviceService.listAllDevices).mockResolvedValue([
      aggregateRow('shared-machine', {
        scope: 'workspace',
        sharedWorkspaces: [
          { id: 'ws-a', name: 'Devices A' },
          { id: 'ws-b', name: 'Devices B' },
        ],
        visibility: 'public',
        workspaceId: 'ws-a',
        workspaceName: 'Devices A',
      }),
    ]);

    const { result } = renderHook(() => useAllWorkspacesDeviceList(), { wrapper });

    await waitFor(() => expect(result.current.isConfirmed).toBe(true));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0].sharedWorkspaces?.map((s) => s.workspaceName)).toEqual([
      'Devices A',
      'Devices B',
    ]);
  });

  it('keeps the aggregate out of the personal / workspace partition', async () => {
    vi.mocked(deviceService.listAllDevices).mockResolvedValue([aggregateRow('shared-machine')]);
    vi.mocked(deviceService.listDevices).mockResolvedValue([device('own-machine')]);

    renderHook(
      () => {
        useAllWorkspacesDeviceList();
        useDeviceStore((s) => s.useFetchDevices)(true);
      },
      { wrapper },
    );

    await waitFor(() =>
      expect(deviceSelectors.isAllDevicesListConfirmed(useDeviceStore.getState())).toBe(true),
    );
    await waitFor(() =>
      expect(deviceSelectors.isDeviceListConfirmed(useDeviceStore.getState())).toBe(true),
    );

    const state = useDeviceStore.getState();
    expect(deviceSelectors.allDevicesList(state).map((d) => d.deviceId)).toEqual([
      'shared-machine',
    ]);
    expect(deviceSelectors.deviceList(state).map((d) => d.deviceId)).toEqual(['own-machine']);
  });

  it('is partitioned by identity, not by the active workspace', () => {
    expect(deviceAllDevicesResource.scope.get()).toBe(`${scope.split(':')[0]}:*`);
  });

  it('does not fetch while disabled', async () => {
    vi.mocked(deviceService.listAllDevices).mockResolvedValue([aggregateRow('shared-machine')]);

    renderHook(() => useAllWorkspacesDeviceList({ enabled: false }), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(deviceService.listAllDevices).not.toHaveBeenCalled();
  });
});
