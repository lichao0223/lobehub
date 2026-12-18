import type { AdminDeviceDetail } from '@lobechat/types';
import { MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { getAdminTerminalAvailability, hasAdminDeviceTerminal } from './terminalAvailability';

const device = (overrides: Partial<AdminDeviceDetail> = {}) =>
  ({ channels: [], online: 'online', terminalSupported: false, ...overrides }) as AdminDeviceDetail;
const channel = (name: string | null) => ({ channel: name, connectedAt: new Date() });

describe('admin device terminal availability', () => {
  it('accepts a live CLI or a desktop that advertises terminal support', () => {
    expect(getAdminTerminalAvailability(device({ channels: [channel('cli')] }))).toBe('ready');
    expect(
      getAdminTerminalAvailability(
        device({ channels: [channel('desktop-dev')], terminalSupported: true }),
      ),
    ).toBe('ready');
    expect(getAdminTerminalAvailability(device({ channels: [channel('desktop')] }))).toBe(
      'unsupported',
    );
  });

  it('lets older gateways with an unnamed connection try the terminal', () => {
    expect(getAdminTerminalAvailability(device({ channels: [channel(null)] }))).toBe('ready');
    expect(getAdminTerminalAvailability(device())).toBe('ready');
  });

  it('keeps the entry visible with an appropriate state for offline and unsupported devices', () => {
    expect(hasAdminDeviceTerminal(device({ online: 'offline' }))).toBe(true);
    expect(hasAdminDeviceTerminal(device({ online: 'unknown' }))).toBe(true);
    expect(hasAdminDeviceTerminal(device({ channels: [channel('other')] }))).toBe(true);
    expect(getAdminTerminalAvailability(device({ online: 'offline' }))).toBe('offline');
    expect(getAdminTerminalAvailability(device({ online: 'unknown' }))).toBe('checking');
    expect(getAdminTerminalAvailability(device({ channels: [channel('other')] }))).toBe(
      'unsupported',
    );
  });

  it('does not expose the gateway relay for managed cloud devices', () => {
    expect(
      hasAdminDeviceTerminal(device({ identitySource: MANAGED_CLOUD_DEVICE_IDENTITY_SOURCE })),
    ).toBe(false);
  });
});
