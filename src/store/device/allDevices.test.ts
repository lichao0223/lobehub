import type { AggregateDeviceListItem } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { toAggregateDeviceRows } from './allDevices';

const row = (
  deviceId: string,
  overrides: Partial<AggregateDeviceListItem> = {},
): AggregateDeviceListItem => ({
  channels: [],
  defaultCwd: null,
  deviceId,
  enroller: null,
  friendlyName: null,
  hostname: null,
  identitySource: null,
  lastSeen: new Date(0).toISOString(),
  online: true,
  platform: null,
  registered: true,
  scope: 'personal',
  sharedWorkspaces: [],
  visibility: null,
  workingDirs: [],
  ...overrides,
});

describe('toAggregateDeviceRows', () => {
  it('keeps one row per deviceId even if the server repeats one', () => {
    expect(toAggregateDeviceRows([row('dev-1'), row('dev-1'), row('dev-2')])).toHaveLength(2);
  });

  it('folds a shared workspace twin into the personal row it came from', () => {
    // The aggregate groups by deviceId, so the personal row itself carries no
    // sources here — the twins do.
    const rows = toAggregateDeviceRows([
      row('personal-1'),
      row('workspace-a-1', {
        scope: 'workspace',
        sharedFromDeviceId: 'personal-1',
        sharedWorkspaces: [{ id: 'ws-a', name: 'Devices A' }],
        visibility: 'public',
        workspaceId: 'ws-a',
      }),
      row('workspace-b-1', {
        scope: 'workspace',
        sharedFromDeviceId: 'personal-1',
        sharedWorkspaces: [{ id: 'ws-b', name: 'Devices B' }],
        visibility: 'public',
        workspaceId: 'ws-b',
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deviceId: 'personal-1', scope: 'personal' });
    expect(rows[0].sharedWorkspaces?.map((s) => s.workspaceName)).toEqual([
      'Devices A',
      'Devices B',
    ]);
  });

  it('does not repeat a source the personal row and its twin both carry', () => {
    const rows = toAggregateDeviceRows([
      row('personal-1', { sharedWorkspaces: [{ id: 'ws-a', name: 'Devices A' }] }),
      row('workspace-a-1', {
        scope: 'workspace',
        sharedFromDeviceId: 'personal-1',
        sharedWorkspaces: [{ id: 'ws-a', name: 'Devices A' }],
        visibility: 'public',
        workspaceId: 'ws-a',
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].sharedWorkspaces?.map((s) => s.workspaceId)).toEqual(['ws-a']);
  });

  it('keeps a workspace row whose source personal device is not in the list', () => {
    const rows = toAggregateDeviceRows([
      row('shared-1', {
        scope: 'workspace',
        sharedFromDeviceId: 'someone-else',
        sharedWorkspaces: [{ id: 'ws-a', name: 'Devices A' }],
        visibility: 'public',
        workspaceId: 'ws-a',
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].deviceId).toBe('shared-1');
  });

  it('turns every source workspace into a named share entry', () => {
    const [device] = toAggregateDeviceRows([
      row('dev-1', {
        scope: 'workspace',
        sharedWorkspaces: [
          { id: 'ws-a', name: 'Devices A' },
          { id: 'ws-b', name: 'Devices B' },
        ],
      }),
    ]);

    expect(device.sharedWorkspaces).toEqual([
      { deviceId: 'dev-1', visibility: 'public', workspaceId: 'ws-a', workspaceName: 'Devices A' },
      { deviceId: 'dev-1', visibility: 'public', workspaceId: 'ws-b', workspaceName: 'Devices B' },
    ]);
  });

  it('leaves a personal-only device without sources', () => {
    expect(toAggregateDeviceRows([row('dev-1')])[0].sharedWorkspaces).toEqual([]);
  });
});
