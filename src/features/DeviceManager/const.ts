import { getDeviceStoreState } from '@/store/device';

/**
 * Re-fetch the device lists. The scope list lives in the device store's replica
 * (partitioned by user + workspace); the cross-workspace aggregate the personal
 * page reads is a separate partition, so both are refreshed — a detail-page
 * edit or a new enrollment shows up on either surface. Refreshing a replica
 * nothing reads is a no-op.
 */
export const refreshDeviceList = () =>
  Promise.all([getDeviceStoreState().refreshDevices(), getDeviceStoreState().refreshAllDevices()]);
