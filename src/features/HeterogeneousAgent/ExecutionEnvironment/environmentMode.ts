import {
  type DeviceExecutionTarget,
  type DeviceListItem,
  isManagedCloudDevice,
} from '@lobechat/types';

export type EnvironmentMode = 'cloud' | 'device' | 'none' | 'sandbox';

/**
 * The mode card the panel opens on.
 *
 * A bound managed cloud device only reads as Cloud Machine where the deployment enables
 * managed cloud devices; with the flag off that card and its panel are not rendered, so the
 * same binding falls back to My Devices, where the row still lists and selects.
 */
export const resolveEnvironmentMode = ({
  boundDevice,
  cloudEnabled,
  target,
}: {
  boundDevice?: DeviceListItem;
  cloudEnabled: boolean;
  target: DeviceExecutionTarget;
}): EnvironmentMode => {
  if (target === 'device' && boundDevice && isManagedCloudDevice(boundDevice)) {
    return cloudEnabled ? 'cloud' : 'device';
  }

  if (target === 'sandbox') return 'sandbox';
  if (target === 'none') return 'none';

  return 'device';
};
