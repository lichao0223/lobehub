import type { DeviceListItem } from '@lobechat/types';

/**
 * The workspaces a device is visible in, as the card's source tag names them.
 * Empty for a device that only exists personally; several entries when the
 * machine is shared into more than one workspace.
 */
export const deviceShareSourceNames = (
  device: Pick<DeviceListItem, 'sharedWorkspaces'>,
): string[] =>
  (device.sharedWorkspaces ?? []).map((share) => share.workspaceName ?? share.workspaceId);
