import { mutate } from '@/libs/swr';
import { getDeviceStoreState } from '@/store/device';

import { OWN_DEVICE_QUOTA_KEY } from './useOwnDeviceQuota';

/**
 * Re-fetch the device lists. The scope list lives in the device store's replica
 * (partitioned by user + workspace); the cross-workspace aggregate the personal
 * page reads is a separate partition, so both are refreshed — a detail-page
 * edit or a new enrollment shows up on either surface. Refreshing a replica
 * nothing reads is a no-op.
 */
export const refreshDeviceList = () =>
  Promise.all([getDeviceStoreState().refreshDevices(), getDeviceStoreState().refreshAllDevices()]);

/**
 * Revalidate cached own-device quota entries across scopes after adding,
 * sharing, or removing a device so the connect wizard and list pill stay in sync.
 */
export const refreshOwnDeviceQuota = () =>
  mutate((key) => Array.isArray(key) && key[0] === OWN_DEVICE_QUOTA_KEY);
