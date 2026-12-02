import { type AdminDeviceDetail, isManagedCloudDevice } from '@lobechat/types';

import { getChannelKind } from '@/features/DeviceManager/channelKind';
import type { DeviceTerminalAvailability } from '@/features/DeviceManager/DeviceTerminal/availability';

/** Managed cloud devices do not have a gateway principal for the admin relay. */
export const hasAdminDeviceTerminal = (device: AdminDeviceDetail): boolean =>
  !isManagedCloudDevice(device);

/** Explain availability before opening a shell, as on the personal device page. */
export const getAdminTerminalAvailability = (
  device: AdminDeviceDetail,
): DeviceTerminalAvailability => {
  if (device.online === 'unknown') return 'checking';
  if (device.online === 'offline') return 'offline';

  const channels = device.channels ?? [];
  // Older gateways cannot name their connection. Let the terminal request
  // determine whether that client supports PTY.
  if (channels.every((channel) => !channel.channel)) return 'ready';

  const supported = channels.some((channel) => {
    const kind = getChannelKind(channel.channel);
    return kind === 'cli' || (kind === 'desktop' && device.terminalSupported);
  });
  return supported ? 'ready' : 'unsupported';
};
