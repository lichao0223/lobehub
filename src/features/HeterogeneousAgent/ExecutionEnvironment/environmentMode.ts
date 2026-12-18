import {
  type DeviceExecutionTarget,
  type DeviceListItem,
  isManagedCloudDevice,
} from '@lobechat/types';

export type EnvironmentMode = 'auto' | 'cloud' | 'device' | 'none' | 'sandbox';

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
  target?: DeviceExecutionTarget;
}): EnvironmentMode | null => {
  // No target yet: the caller has not picked a scope, so no card is active.
  if (!target) return null;

  if (target === 'device' && boundDevice && isManagedCloudDevice(boundDevice)) {
    return cloudEnabled ? 'cloud' : 'device';
  }

  if (target === 'auto') return 'auto';
  if (target === 'sandbox') return 'sandbox';
  // Only a heterogeneous device-only provider still resolves `none`: its
  // pending selection, where no card is active until the user picks a device.
  // No card selects it any more, so this only honours an agent saved before
  // Chat Only was retired.
  if (target === 'none') return 'none';

  return 'device';
};
