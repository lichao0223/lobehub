import type { DeviceWorkspaceShare } from '@lobechat/types';
import { MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import {
  canOfferDeviceShare,
  hasPrivateShare,
  removeConfirmDescKey,
  SHARE_DEVICE_DEFAULT_VISIBILITY,
} from './deviceCardActions';

const connected = {
  identitySource: 'machine-id',
  registered: true,
  scope: 'personal' as const,
};
const managed = { ...connected, identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE };

describe('canOfferDeviceShare', () => {
  it('offers sharing for a registered personal device the user connected', () => {
    expect(canOfferDeviceShare(connected)).toBe(true);
  });

  // Regression: the card offered "Share to Workspace" on a managed cloud
  // device, which the server always refuses.
  it('never offers sharing for a managed cloud device', () => {
    expect(canOfferDeviceShare(managed)).toBe(false);
  });

  it('never offers sharing for a workspace or unregistered row', () => {
    expect(canOfferDeviceShare({ ...connected, scope: 'workspace' })).toBe(false);
    expect(canOfferDeviceShare({ ...connected, registered: false })).toBe(false);
  });
});

describe('removeConfirmDescKey', () => {
  // Regression: removing a managed cloud device said it could register again,
  // but the removal deletes it.
  it('warns that removing a managed cloud device deletes it', () => {
    expect(removeConfirmDescKey(managed)).toBe('devices.managed.remove.confirmDesc');
  });

  it('keeps the reconnect wording for a connected device', () => {
    expect(removeConfirmDescKey(connected)).toBe('devices.remove.confirmDesc');
  });
});

describe('SHARE_DEVICE_DEFAULT_VISIBILITY', () => {
  // Regression: the share dialog opened on 'private', so "share to workspace"
  // produced a row only its sharer could see and every other member stayed
  // locked out of the device.
  it('shares to the workspace by default', () => {
    expect(SHARE_DEVICE_DEFAULT_VISIBILITY).toBe('public');
  });
});

describe('hasPrivateShare', () => {
  const share = (
    workspaceId: string,
    visibility: DeviceWorkspaceShare['visibility'],
  ): DeviceWorkspaceShare => ({
    deviceId: `dev-${workspaceId}`,
    visibility,
    workspaceId,
    workspaceName: workspaceId,
  });

  it('flags a device that still holds a private share', () => {
    expect(hasPrivateShare([share('ws-a', 'private')])).toBe(true);
  });

  // Regression: an unconditional hint sent users to publish a share that was
  // already visible to everyone.
  it('stays quiet when every share is workspace-visible', () => {
    expect(hasPrivateShare([share('ws-a', 'public'), share('ws-b', 'public')])).toBe(false);
  });

  it('treats a device with no shares as having nothing private', () => {
    expect(hasPrivateShare(undefined)).toBe(false);
    expect(hasPrivateShare([])).toBe(false);
  });
});
