/**
 * @vitest-environment happy-dom
 *
 * The create form's device field lists the existing devices the new agent's
 * runs can reach, and the empty state names the pool it looked in.
 */
import type { DeviceListItem } from '@lobechat/types';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DeviceField from './DeviceField';

const state = vi.hoisted(() => ({
  devices: [] as DeviceListItem[],
  scope: undefined as string | undefined,
  workspaceId: null as null | string,
}));

const device = (overrides: Partial<DeviceListItem>): DeviceListItem =>
  ({
    channels: [],
    defaultCwd: null,
    deviceId: 'device',
    enroller: null,
    friendlyName: null,
    hostname: null,
    identitySource: null,
    lastSeen: '',
    online: true,
    platform: null,
    registered: true,
    scope: 'personal',
    visibility: null,
    workingDirs: [],
    ...overrides,
  }) as DeviceListItem;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { ns?: string }) => (options?.ns ? `${options.ns}:${key}` : key),
  }),
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => state.workspaceId,
}));

vi.mock('@/features/DeviceManager/useScopedDeviceList', () => ({
  useScopedDeviceList: (scope: string) => {
    state.scope = scope;
    return {
      data: state.devices,
      error: undefined,
      isConfirmed: true,
      isLoading: false,
      isValidating: false,
      mutate: vi.fn(),
    };
  },
}));

vi.mock('@/features/DeviceManager/useDeviceSelectOptions', () => ({
  useDeviceSelectOptions: (devices: DeviceListItem[]) =>
    devices.map((item) => ({
      label: `device-label:${item.deviceId}`,
      value: item.deviceId,
    })),
}));

vi.mock('@/styles/density', () => ({
  useDensityTokens: () => ({ fontSize: 14, lineHeight: 22, spaceXs: 4 }),
}));

const cloudHost = { state: 'hidden' } as const;

const renderField = (props: Partial<Parameters<typeof DeviceField>[0]> = {}) =>
  render(
    <DeviceField
      cloudHost={cloudHost}
      value={'auto'}
      onChange={vi.fn()}
      onSelectDevice={vi.fn()}
      {...props}
    />,
  );

beforeEach(() => {
  state.devices = [];
  state.scope = undefined;
  state.workspaceId = null;
});

afterEach(cleanup);

describe('DeviceField existing devices', () => {
  it('places existing devices right after the auto row', () => {
    state.devices = [device({ deviceId: 'own' })];

    renderField();

    const autoRow = screen.getByText('settingAgent.device.auto.title').closest('button')!;
    const existingGroup = screen.getByRole('group', { name: 'settingAgent.device.existing.title' });
    expect(autoRow.compareDocumentPosition(existingGroup)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(existingGroup).getByText('device-label:own')).toBeInTheDocument();
  });

  it('lists a workspace shared device for a personal agent', () => {
    state.devices = [
      device({ deviceId: 'own' }),
      device({ deviceId: 'shared', scope: 'workspace', visibility: 'public', workspaceId: 'ws-1' }),
    ];

    renderField();

    expect(state.scope).toBe('personal');
    expect(screen.getByText('device-label:shared')).toBeInTheDocument();
  });

  it('keeps a workspace agent on its own workspace and hides other workspaces and personal devices', () => {
    state.workspaceId = 'ws-1';
    state.devices = [
      device({
        deviceId: 'ws-active',
        scope: 'workspace',
        visibility: 'public',
        workspaceId: 'ws-1',
      }),
      device({
        deviceId: 'ws-other',
        scope: 'workspace',
        visibility: 'public',
        workspaceId: 'ws-2',
      }),
      device({ deviceId: 'own' }),
    ];

    renderField();

    expect(state.scope).toBe('workspace');
    expect(screen.getByText('device-label:ws-active')).toBeInTheDocument();
    expect(screen.queryByText('device-label:ws-other')).toBeNull();
    expect(screen.queryByText('device-label:own')).toBeNull();
  });

  it('says whether the personal or workspace pool is empty', () => {
    renderField();
    expect(screen.getByText('settingAgent.device.existing.empty')).toBeInTheDocument();

    cleanup();
    state.workspaceId = 'ws-1';
    renderField();
    expect(screen.getByText('settingAgent.device.existing.emptyWorkspace')).toBeInTheDocument();
  });

  it('reports the picked device metadata and says it pins the agent to that machine', () => {
    const onSelectDevice = vi.fn();
    const shared = device({
      deviceId: 'shared',
      scope: 'workspace',
      visibility: 'public',
    });
    state.devices = [shared];

    const { rerender } = renderField({ onSelectDevice });

    fireEvent.click(screen.getByText('device-label:shared').closest('button')!);
    expect(onSelectDevice).toHaveBeenCalledExactlyOnceWith({
      deviceId: 'shared',
      scope: 'workspace',
      visibility: 'public',
    });

    rerender(
      <DeviceField
        cloudHost={cloudHost}
        selectedDeviceId={'shared'}
        value={'auto'}
        onChange={vi.fn()}
        onSelectDevice={onSelectDevice}
      />,
    );
    expect(screen.getByText('settingAgent.device.existing.selectedDesc')).toBeInTheDocument();
  });

  it('keeps the built-in rows selectable and clears the device when one is picked', () => {
    const onChange = vi.fn();
    state.devices = [device({ deviceId: 'own' })];

    renderField({ onChange, selectedDeviceId: 'own' });

    fireEvent.click(screen.getByText('settingAgent.device.sandbox.title').closest('button')!);
    expect(onChange).toHaveBeenCalledExactlyOnceWith('sandbox');
  });
});
