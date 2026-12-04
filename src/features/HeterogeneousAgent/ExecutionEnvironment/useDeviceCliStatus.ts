import type { DeviceScope } from '@lobechat/types';

import { useScopedDeviceList } from '@/features/DeviceManager/useScopedDeviceList';

import { getBoundDevicePresence } from './boundDevicePresence';
import { resolveDeviceCliState } from './deviceCliStatus';
import { useDeviceAgentScan } from './useDeviceAgentScan';

/**
 * The agent CLI on a bound device, probed over the device gateway.
 *
 * The device row comes from the same list the environment picker offered it
 * from, so a machine a personal agent picked out of a workspace pool resolves
 * to a row — online or offline — instead of reading as removed.
 *
 * Scans only once the device is known to be online. Redetect re-scans an
 * online device and re-checks presence otherwise, since an offline device
 * cannot answer a scan.
 */
export const useDeviceCliStatus = ({
  agentType,
  deviceId,
  scope,
}: {
  agentType: string;
  deviceId: string;
  scope: DeviceScope;
}) => {
  const {
    data: devices,
    isConfirmed,
    isValidating: isRefreshingDevices,
    mutate: refreshDevices,
  } = useScopedDeviceList(scope);
  const device = devices?.find((item) => item.deviceId === deviceId);
  const presence = getBoundDevicePresence(deviceId, device, isConfirmed);
  const scan = useDeviceAgentScan(presence === 'online' ? deviceId : undefined);

  const redetect = () => {
    void (presence === 'online' ? scan.mutate() : refreshDevices());
  };

  return {
    device,
    isRedetecting: scan.isValidating || isRefreshingDevices,
    redetect,
    state: resolveDeviceCliState({
      agentType,
      presence,
      scan: scan.data,
      scanError: scan.error,
    }),
  };
};
