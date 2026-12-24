import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { describeWorktreeToggle, useWorktreeIsolation } from './useWorktreeIsolation';

const deviceState = vi.hoisted(() => ({
  allDevices: [] as { deviceId: string; sharedByAdmin?: boolean; visibility?: string }[],
  devices: [] as { deviceId: string; sharedByAdmin?: boolean; visibility?: string }[],
}));

const countRunningTopicsInDirectory = vi.hoisted(() => vi.fn());

vi.mock('@/services/device', () => ({
  deviceService: { countRunningTopicsInDirectory },
}));

vi.mock('@/store/device', () => ({
  deviceSelectors: {
    allDevicesList: (state: typeof deviceState) => state.allDevices,
    getDeviceById:
      (deviceId?: string) =>
      (
        state: typeof deviceState,
      ): { deviceId: string; sharedByAdmin?: boolean; visibility?: string } | undefined =>
        state.devices.find((device) => device.deviceId === deviceId),
  },
  useDeviceStore: (selector: (state: typeof deviceState) => unknown) => selector(deviceState),
}));

const personal = { enabled: false, ready: true, running: 0, shared: false };

describe('describeWorktreeToggle', () => {
  it('shows a workspace-shared machine as on and not togglable, with the reason', () => {
    const view = describeWorktreeToggle({ ...personal, shared: true });

    expect(view.on).toBe(true);
    expect(view.interactive).toBe(false);
    // The shared state renders the shared title / reason / running copy.
    expect(view.state).toBe('shared');
  });

  it('leaves a personal device switch free, with no forced copy', () => {
    const view = describeWorktreeToggle(personal);

    expect(view.on).toBe(false);
    expect(view.interactive).toBe(true);
    expect(view.state).toBe('off');
    expect(view.runningCount).toBe(0);
  });

  it('keeps the existing on copy and behaviour for a personal device', () => {
    const view = describeWorktreeToggle({ ...personal, enabled: true, running: 3 });

    expect(view.on).toBe(true);
    expect(view.interactive).toBe(true);
    expect(view.state).toBe('on');
    // The running count is part of the shared-machine explanation only.
    expect(view.runningCount).toBe(0);
  });

  it('waits for the preference before letting a personal switch be clicked', () => {
    expect(describeWorktreeToggle({ ...personal, ready: false }).interactive).toBe(false);
  });

  it('shows the running count only when more than one conversation shares the directory', () => {
    expect(describeWorktreeToggle({ ...personal, running: 0, shared: true }).runningCount).toBe(0);
    expect(describeWorktreeToggle({ ...personal, running: 1, shared: true }).runningCount).toBe(0);
    expect(describeWorktreeToggle({ ...personal, running: 2, shared: true }).runningCount).toBe(2);
  });
});

describe('useWorktreeIsolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deviceState.devices = [];
    deviceState.allDevices = [];
    countRunningTopicsInDirectory.mockResolvedValue(0);
  });

  it('reads the running count for a workspace-shared machine', async () => {
    deviceState.devices = [{ deviceId: 'dev-shared', visibility: 'public' }];
    countRunningTopicsInDirectory.mockResolvedValue(2);

    const { result } = renderHook(() => useWorktreeIsolation('dev-shared', '/repo'));

    expect(result.current.shared).toBe(true);
    await waitFor(() => expect(result.current.running).toBe(2));
    expect(countRunningTopicsInDirectory).toHaveBeenCalledWith('dev-shared', '/repo');
  });

  it('resolves a workspace device from the aggregate in personal scope', () => {
    deviceState.allDevices = [{ deviceId: 'dev-workspace', sharedByAdmin: true }];

    const { result } = renderHook(() => useWorktreeIsolation('dev-workspace', '/repo'));

    expect(result.current.shared).toBe(true);
  });

  it('treats a machine in the workspace shared pool as shared', () => {
    deviceState.devices = [{ deviceId: 'dev-pool', visibility: 'public' }];

    const { result } = renderHook(() => useWorktreeIsolation('dev-pool', '/repo'));

    expect(result.current.shared).toBe(true);
  });

  it('does not read a count for a personal device or a private enrollment', () => {
    deviceState.devices = [{ deviceId: 'dev-personal' }];

    const { result } = renderHook(() => useWorktreeIsolation('dev-personal', '/repo'));

    expect(result.current).toEqual({ running: 0, shared: false });
    expect(countRunningTopicsInDirectory).not.toHaveBeenCalled();

    deviceState.devices = [{ deviceId: 'dev-private', visibility: 'private' }];
    const { result: privateResult } = renderHook(() =>
      useWorktreeIsolation('dev-private', '/repo'),
    );

    expect(privateResult.current).toEqual({ running: 0, shared: false });
  });

  it('keeps the switch readable when the count cannot be read', async () => {
    deviceState.devices = [{ deviceId: 'dev-shared', sharedByAdmin: true }];
    countRunningTopicsInDirectory.mockRejectedValue(new Error('offline'));

    const { result } = renderHook(() => useWorktreeIsolation('dev-shared', '/repo'));

    await waitFor(() => expect(countRunningTopicsInDirectory).toHaveBeenCalled());
    expect(result.current).toEqual({ running: 0, shared: true });
  });
});
