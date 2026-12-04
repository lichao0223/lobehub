import type { DeviceListItem, DeviceVisibility, DeviceWorkspaceShare } from '@lobechat/types';
import { isManagedCloudDevice } from '@lobechat/types';

type CardDevice = Pick<DeviceListItem, 'identitySource' | 'registered' | 'scope'>;

/**
 * Visibility the share dialog opens on. Choosing "share to workspace" and
 * getting a private row is the opposite of what was asked, and a private share
 * is invisible to every other member — so workspace-visible is the default and
 * only an explicit pick in the dialog makes it private.
 */
export const SHARE_DEVICE_DEFAULT_VISIBILITY: DeviceVisibility = 'public';

/**
 * Whether the device still holds a private workspace share. Those rows exist
 * only for their sharer — every other member is filtered out of them — so the
 * detail page flags them and offers a one-click publish.
 */
export const hasPrivateShare = (shares: DeviceWorkspaceShare[] | undefined): boolean =>
  (shares ?? []).some((share) => share.visibility === 'private');

/**
 * Whether the device card offers "Share to Workspace". Only a registered
 * personal device the user connected can be shared: the share flow asks the
 * machine's desktop app for a workspace identity, and the server refuses a
 * managed cloud device.
 */
export const canOfferDeviceShare = (device: CardDevice): boolean =>
  device.scope === 'personal' && device.registered && !isManagedCloudDevice(device);

/**
 * Locale key (namespace `setting`) of the remove confirmation body. Removing a
 * managed cloud device deletes it. A connected device can register again.
 */
export const removeConfirmDescKey = (
  device: Pick<DeviceListItem, 'identitySource'>,
): 'devices.managed.remove.confirmDesc' | 'devices.remove.confirmDesc' =>
  isManagedCloudDevice(device)
    ? 'devices.managed.remove.confirmDesc'
    : 'devices.remove.confirmDesc';
