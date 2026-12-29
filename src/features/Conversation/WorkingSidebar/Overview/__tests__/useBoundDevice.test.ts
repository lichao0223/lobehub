import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PRESENCE_REFRESH_INTERVAL_MS, useBoundDevice } from '../useBoundDevice';

const useDeviceList = vi.fn();
const useAllWorkspacesDeviceList = vi.fn();
const mutate = vi.fn();
const aggregateMutate = vi.fn();

const workspace = vi.hoisted(() => ({ id: undefined as string | undefined }));
const aggregateRows = vi.hoisted(() => ({ current: [] as unknown[] }));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => workspace.id,
}));

vi.mock('@/store/device', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/device')>();

  return {
    ...actual,
    useAllWorkspacesDeviceList: (...args: unknown[]) => useAllWorkspacesDeviceList(...args),
    useDeviceList: (...args: unknown[]) => useDeviceList(...args),
    useDeviceStore: (selector: (state: unknown) => unknown) =>
      selector({ allDevicesMap: { all: aggregateRows.current } }),
  };
});

const listState = (state: {
  data?: unknown;
  error?: unknown;
  isConfirmed?: boolean;
  isLoading?: boolean;
}) => useDeviceList.mockReturnValue({ isConfirmed: true, isLoading: false, mutate, ...state });

const aggregateState = (state: { error?: unknown; isConfirmed?: boolean; isLoading?: boolean }) =>
  useAllWorkspacesDeviceList.mockReturnValue({
    data: undefined,
    error: undefined,
    isConfirmed: true,
    isLoading: false,
    isValidating: false,
    mutate: aggregateMutate,
    ...state,
  });

const aggregateRow = (deviceId: string, overrides: Record<string, unknown> = {}) => ({
  channels: [],
  defaultCwd: null,
  deviceId,
  enroller: null,
  friendlyName: 'tellhowsoft',
  hostname: 'tellhowsoft',
  identitySource: null,
  lastSeen: new Date(0).toISOString(),
  online: true,
  platform: 'linux',
  registered: true,
  scope: 'workspace',
  sharedWorkspaces: [{ id: 'ws-1', name: '自动化流水线' }],
  visibility: 'public',
  workingDirs: [],
  workspaceId: 'ws-1',
  ...overrides,
});

describe('useBoundDevice', () => {
  beforeEach(() => {
    useDeviceList.mockReset();
    useAllWorkspacesDeviceList.mockReset();
    mutate.mockReset();
    aggregateMutate.mockReset();
    workspace.id = undefined;
    aggregateRows.current = [];
    aggregateState({});
    listState({ data: [{ deviceId: 'dev-1' }, { deviceId: 'dev-2' }] });
  });

  it('polls device presence while the Overview is on screen', () => {
    renderHook(() => useBoundDevice('dev-1', true));

    expect(useDeviceList).toHaveBeenCalledWith({ refreshInterval: PRESENCE_REFRESH_INTERVAL_MS });
  });

  it('stops polling device presence while the Overview is hidden', () => {
    renderHook(() => useBoundDevice('dev-1', false));

    expect(useDeviceList).toHaveBeenCalledWith({ refreshInterval: 0 });
  });

  it('resolves the bound device from the list', () => {
    const { result } = renderHook(() => useBoundDevice('dev-2', true));

    expect(result.current).toEqual({ device: { deviceId: 'dev-2' }, status: 'ready' });
  });

  it('reports a loaded list without the device as absent', () => {
    const { result } = renderHook(() => useBoundDevice('gone', true));

    expect(result.current).toEqual({ status: 'absent' });
  });

  it('reports the first load as loading', () => {
    listState({ isLoading: true });

    const { result } = renderHook(() => useBoundDevice('dev-1', true));

    expect(result.current).toEqual({ status: 'loading' });
  });

  it('reports a failed first load as an error with a retry, not as absent', () => {
    listState({ error: new Error('network') });

    const { result } = renderHook(() => useBoundDevice('dev-1', true));

    expect(result.current.status).toBe('error');
    if (result.current.status === 'error') result.current.retry();
    expect(mutate).toHaveBeenCalledOnce();
  });

  it('keeps showing cached data when a later revalidation fails', () => {
    listState({ data: [{ deviceId: 'dev-1' }], error: new Error('network') });

    const { result } = renderHook(() => useBoundDevice('dev-1', true));

    expect(result.current).toEqual({ device: { deviceId: 'dev-1' }, status: 'ready' });
  });

  // A reload restores the list from storage; a stale (or capped) copy may
  // simply not include the device yet.
  it('keeps a device missing from the stored copy pending until the server answers', () => {
    listState({ data: [{ deviceId: 'dev-1' }], isConfirmed: false });

    const { result } = renderHook(() => useBoundDevice('dev-2', true));

    expect(result.current).toEqual({ status: 'loading' });
  });

  it('offers a retry when the refresh over a stored copy without the device fails', () => {
    listState({ data: [{ deviceId: 'dev-1' }], error: new Error('network'), isConfirmed: false });

    const { result } = renderHook(() => useBoundDevice('dev-2', true));

    expect(result.current.status).toBe('error');
  });

  it('paints a device the stored copy already has', () => {
    listState({ data: [{ deviceId: 'dev-1' }], isConfirmed: false });

    const { result } = renderHook(() => useBoundDevice('dev-1', true));

    expect(result.current).toEqual({ device: { deviceId: 'dev-1' }, status: 'ready' });
  });

  it('resolves a workspace-shared device from the raw aggregate in the personal scope', () => {
    listState({ data: [{ deviceId: 'dev-1' }] });
    aggregateRows.current = [aggregateRow('shared-dev-1')];

    const { result } = renderHook(() => useBoundDevice('shared-dev-1', true));

    expect(result.current).toMatchObject({
      device: { deviceId: 'shared-dev-1', hostname: 'tellhowsoft', scope: 'workspace' },
      status: 'ready',
    });
    expect(useAllWorkspacesDeviceList).toHaveBeenCalledWith({
      enabled: true,
      refreshInterval: PRESENCE_REFRESH_INTERVAL_MS,
    });
  });

  it('finds a workspace twin of a personal device in the raw aggregate rows', () => {
    listState({ data: [{ deviceId: 'personal-dev-1' }] });
    aggregateRows.current = [
      aggregateRow('personal-dev-1', { scope: 'personal', sharedWorkspaces: [] }),
      aggregateRow('twin-dev-1', { sharedFromDeviceId: 'personal-dev-1' }),
    ];

    const { result } = renderHook(() => useBoundDevice('twin-dev-1', true));

    expect(result.current).toMatchObject({
      device: { deviceId: 'twin-dev-1', scope: 'workspace' },
      status: 'ready',
    });
  });

  it('stays pending instead of reporting absent until the aggregate is confirmed', () => {
    listState({ data: [{ deviceId: 'dev-1' }] });
    aggregateState({ isConfirmed: false });

    const { result } = renderHook(() => useBoundDevice('shared-dev-1', true));

    expect(result.current).toEqual({ status: 'loading' });
  });

  it('offers a retry for an aggregate read failure and refreshes both lists', () => {
    listState({ data: [{ deviceId: 'dev-1' }] });
    aggregateState({ error: new Error('network'), isConfirmed: false });

    const { result } = renderHook(() => useBoundDevice('shared-dev-1', true));

    expect(result.current.status).toBe('error');
    if (result.current.status === 'error') result.current.retry();
    expect(mutate).toHaveBeenCalledOnce();
    expect(aggregateMutate).toHaveBeenCalledOnce();
  });

  it('does not resolve aggregate rows while a workspace is active', () => {
    workspace.id = 'ws-1';
    listState({ data: [{ deviceId: 'dev-1' }] });
    aggregateRows.current = [aggregateRow('shared-dev-1')];

    const { result } = renderHook(() => useBoundDevice('shared-dev-1', true));

    expect(result.current).toEqual({ status: 'absent' });
    expect(useAllWorkspacesDeviceList).toHaveBeenCalledWith({
      enabled: false,
      refreshInterval: PRESENCE_REFRESH_INTERVAL_MS,
    });
  });
});
