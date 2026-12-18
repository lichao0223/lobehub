import type { DeviceListItem } from '@lobechat/types';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deviceService } from '@/services/device';
import * as deviceList from '@/store/device/useDeviceList';

import { useDeviceCliStatus } from './useDeviceCliStatus';

const linuxDevice = {
  channels: [],
  deviceId: 'device-us-1',
  friendlyName: 'US Node 1',
  online: true,
  platform: 'linux',
  scope: 'personal',
} as unknown as DeviceListItem;

const refreshDevices = vi.fn();

const mockList = (devices: DeviceListItem[]) => ({
  data: devices,
  error: undefined,
  isConfirmed: true,
  isLoading: false,
  isValidating: false,
  mutate: refreshDevices,
});

// Both lists the hook can read: the workspace pool and the cross-workspace
// aggregate a personal agent uses.
const mockDevices = (devices: DeviceListItem[], aggregateDevices: DeviceListItem[] = []) => {
  vi.spyOn(deviceList, 'useDeviceList').mockReturnValue(mockList(devices));
  vi.spyOn(deviceList, 'useAllWorkspacesDeviceList').mockReturnValue(mockList(aggregateDevices));
};

// A fresh SWR cache per test, so one test's scan never answers another's.
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(SWRConfig, { value: { dedupingInterval: 0, provider: () => new Map() } }, children);

const renderStatus = (scope: 'personal' | 'workspace' = 'workspace') =>
  renderHook(
    () => useDeviceCliStatus({ agentType: 'claude-code', deviceId: 'device-us-1', scope }),
    {
      wrapper,
    },
  );

describe('useDeviceCliStatus', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    refreshDevices.mockReset();
  });

  it('scans the bound device and reports the CLI missing there', async () => {
    mockDevices([linuxDevice]);
    const scanAgents = vi
      .spyOn(deviceService, 'scanAgents')
      .mockResolvedValue({ agents: { 'claude-code': { available: false } }, externalAgents: [] });

    const { result } = renderStatus();

    await waitFor(() => expect(result.current.state).toEqual({ status: 'unavailable' }));
    expect(scanAgents).toHaveBeenCalledWith({ deviceId: 'device-us-1' });
    expect(result.current.device?.friendlyName).toBe('US Node 1');
  });

  it('reports the version the device found', async () => {
    mockDevices([linuxDevice]);
    vi.spyOn(deviceService, 'scanAgents').mockResolvedValue({
      agents: { 'claude-code': { available: true, version: '2.1.0' } },
      externalAgents: [],
    });

    const { result } = renderStatus();

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: 'available', version: '2.1.0' }),
    );
  });

  it('does not scan an offline device', () => {
    mockDevices([{ ...linuxDevice, online: false }]);
    const scanAgents = vi.spyOn(deviceService, 'scanAgents');

    const { result } = renderStatus();

    expect(result.current.state).toEqual({ status: 'offline' });
    expect(scanAgents).not.toHaveBeenCalled();
  });

  it('re-checks presence instead of scanning when redetecting an offline device', () => {
    mockDevices([{ ...linuxDevice, online: false }]);
    const scanAgents = vi.spyOn(deviceService, 'scanAgents');

    const { result } = renderStatus();
    act(() => result.current.redetect());

    expect(refreshDevices).toHaveBeenCalledTimes(1);
    expect(scanAgents).not.toHaveBeenCalled();
  });

  it('re-scans an online device on redetect', async () => {
    mockDevices([linuxDevice]);
    const scanAgents = vi
      .spyOn(deviceService, 'scanAgents')
      .mockResolvedValueOnce({
        agents: { 'claude-code': { available: false } },
        externalAgents: [],
      })
      .mockResolvedValueOnce({
        agents: { 'claude-code': { available: true } },
        externalAgents: [],
      });

    const { result } = renderStatus();
    await waitFor(() => expect(result.current.state).toEqual({ status: 'unavailable' }));

    act(() => result.current.redetect());

    await waitFor(() => expect(result.current.state).toEqual({ status: 'available' }));
    expect(scanAgents).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed scan apart from a missing CLI', async () => {
    mockDevices([linuxDevice]);
    vi.spyOn(deviceService, 'scanAgents').mockResolvedValue({
      agents: {},
      error: 'Device tool call failed',
      externalAgents: [],
    });

    const { result } = renderStatus();

    await waitFor(() =>
      expect(result.current.state).toEqual({
        reason: 'Device tool call failed',
        status: 'scanFailed',
      }),
    );
  });

  // T-201: a personal agent can bind a machine shared to one of its workspaces,
  // and the workspace-scoped list never holds that row. Reading it there made
  // the bound machine look removed right under the picker that just offered it.
  it('resolves a personal agent bound to a workspace-shared device', async () => {
    mockDevices([], [{ ...linuxDevice, deviceId: 'device-ws-1', scope: 'workspace' }]);
    vi.spyOn(deviceService, 'scanAgents').mockResolvedValue({
      agents: { 'claude-code': { available: true, version: '2.1.0' } },
      externalAgents: [],
    });

    const { result } = renderHook(
      () =>
        useDeviceCliStatus({
          agentType: 'claude-code',
          deviceId: 'device-ws-1',
          scope: 'personal',
        }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: 'available', version: '2.1.0' }),
    );
    expect(result.current.device?.deviceId).toBe('device-ws-1');
  });
});
