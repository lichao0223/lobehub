'use client';

import type { DeviceListItem } from '@lobechat/types';
import { useCallback } from 'react';

import { useProjectDeviceList } from '@/features/DeviceManager/useScopedDeviceList';

/**
 * The machines a project's execution environments are read against, through the
 * project's own pool: a personal project resolves a folder on a machine its
 * workspace shared with it, instead of falling back to the raw device id and a
 * blank platform.
 */
export const useProjectExecutionDevices = () => {
  const request = useProjectDeviceList();
  const devices = request.data;
  const deviceFor = useCallback(
    (deviceId: string): DeviceListItem | undefined =>
      devices?.find((device) => device.deviceId === deviceId),
    [devices],
  );

  return { ...request, deviceFor };
};
