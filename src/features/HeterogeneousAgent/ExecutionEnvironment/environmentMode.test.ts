import { type DeviceListItem, MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { resolveEnvironmentMode } from './environmentMode';

const boundDevice = (identitySource: string | null) =>
  ({ deviceId: 'dev_1', identitySource }) as DeviceListItem;

describe('resolveEnvironmentMode', () => {
  it('opens on My Devices for a local or plain device binding', () => {
    expect(resolveEnvironmentMode({ cloudEnabled: false, target: 'device' })).toBe('device');
    expect(
      resolveEnvironmentMode({
        boundDevice: boundDevice('client'),
        cloudEnabled: false,
        target: 'device',
      }),
    ).toBe('device');
  });

  it('keeps the other modes untouched', () => {
    expect(resolveEnvironmentMode({ cloudEnabled: false, target: 'sandbox' })).toBe('sandbox');
    expect(resolveEnvironmentMode({ cloudEnabled: true, target: 'none' })).toBe('none');
  });

  // Auto-select became its own run mode card upstream (2026-12-18); the panel
  // must open on it instead of falling through to My Devices.
  it('opens on Auto-select for an agent saved with that target', () => {
    expect(resolveEnvironmentMode({ cloudEnabled: false, target: 'auto' })).toBe('auto');
  });

  it('opens on Cloud Machine for a bound managed cloud device where the feature is enabled', () => {
    expect(
      resolveEnvironmentMode({
        boundDevice: boundDevice(MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE),
        cloudEnabled: true,
        target: 'device',
      }),
    ).toBe('cloud');
  });

  // Regression: the Cloud Machine card and panel are gated behind enableManagedCloudDevice,
  // so a managed binding without the feature must land on My Devices instead of an empty page.
  it('falls back to My Devices for a managed cloud device once the feature is off', () => {
    expect(
      resolveEnvironmentMode({
        boundDevice: boundDevice(MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE),
        cloudEnabled: false,
        target: 'device',
      }),
    ).toBe('device');
  });
});
