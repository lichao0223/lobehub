import type { AggregateDeviceListItem, DeviceListItem } from '@lobechat/types';

import { useActiveWorkspaceId } from '@/business/client/hooks/useActiveWorkspaceId';
import {
  deviceSelectors,
  useAllWorkspacesDeviceList,
  useDeviceList,
  useDeviceStore,
} from '@/store/device';
import { toAggregateDeviceRows } from '@/store/device/allDevices';

/** Re-reads presence so a device that drops or reconnects shows it without a refocus. */
export const PRESENCE_REFRESH_INTERVAL_MS = 30_000;

export type BoundDeviceState =
  | { status: 'loading' }
  | { retry: () => void; status: 'error' }
  /** The server's list lacks the device: it was removed or never shared. */
  | { status: 'absent' }
  | { device: DeviceListItem; status: 'ready' };

/**
 * The device a topic is bound to, kept live while the Overview is on screen.
 * The device list does not poll on its own, so without this a device that
 * disconnects keeps its old presence until the window is refocused.
 *
 * A failed read is kept apart from a missing device, so the section can offer
 * a retry instead of silently disappearing. Cached data wins over a later
 * failed revalidation: the last known state beats an error row. A stored copy
 * that lacks the device proves nothing (it may be stale, or past the
 * persisted-row cap), so "absent" waits for the server's list.
 *
 * In the personal scope a workspace-shared device is missing from the personal
 * device list: only the cross-workspace aggregate lists it (T-240). The raw
 * aggregate rows are read directly — the folded list drops a personal device's
 * workspace twin, hiding the device id a project directory is bound to.
 */
export const useBoundDevice = (deviceId: string, active: boolean): BoundDeviceState => {
  const isPersonal = !useActiveWorkspaceId();
  const refreshInterval = active ? PRESENCE_REFRESH_INTERVAL_MS : 0;
  const {
    data: devices,
    error,
    isConfirmed,
    isLoading,
    mutate,
  } = useDeviceList({ refreshInterval });

  const aggregate = useAllWorkspacesDeviceList({ enabled: isPersonal, refreshInterval });
  const aggregateRows = useDeviceStore(deviceSelectors.allDevicesList);

  const device = devices?.find((item) => item.deviceId === deviceId);
  if (device) return { device, status: 'ready' };

  const sharedRow: AggregateDeviceListItem | undefined = isPersonal
    ? aggregateRows.find((row) => row.deviceId === deviceId)
    : undefined;
  if (sharedRow) return { device: toAggregateDeviceRows([sharedRow])[0], status: 'ready' };

  const aggregateConfirmed = !isPersonal || aggregate.isConfirmed;
  if (devices && isConfirmed && aggregateConfirmed) return { status: 'absent' };

  const readError = error ?? (isPersonal ? aggregate.error : undefined);
  if (readError) {
    return {
      retry: () => {
        void mutate();
        if (isPersonal) void aggregate.mutate();
      },
      status: 'error',
    };
  }

  if (isLoading || devices || (isPersonal && aggregate.isLoading)) return { status: 'loading' };

  // A stored aggregate copy that lacks the row proves nothing until the server
  // confirms it; wait instead of reporting the device absent.
  if (isPersonal && !aggregate.isConfirmed) return { status: 'loading' };

  return { status: 'absent' };
};
