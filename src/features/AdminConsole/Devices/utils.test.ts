import type { AdminDeviceGroup, AdminDeviceGroupMember, AdminDeviceSummary } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import {
  buildDeviceListParams,
  DEFAULT_DEVICE_FILTERS,
  deviceDisplayName,
  deviceGroupName,
  deviceGroupPlatform,
  deviceGroupSecondaryName,
  deviceRowKey,
  deviceSecondaryName,
  groupOwnerships,
  hasActiveDeviceFilters,
  isDevicePagePartial,
  memberDetailHref,
  memberDisplayName,
  ownerDisplayName,
  PAGE_SIZE,
} from './utils';

const filters = (overrides: Partial<typeof DEFAULT_DEVICE_FILTERS> = {}) => ({
  ...DEFAULT_DEVICE_FILTERS,
  ...overrides,
});

describe('buildDeviceListParams', () => {
  it('sends nothing for the default view', () => {
    expect(buildDeviceListParams(filters())).toEqual({
      online: undefined,
      page: 1,
      pageSize: PAGE_SIZE,
      q: undefined,
      scope: undefined,
      visibility: undefined,
    });
  });

  it('trims the keyword and drops a blank one', () => {
    expect(buildDeviceListParams(filters({ keyword: '  mac-mini  ' })).q).toBe('mac-mini');
    expect(buildDeviceListParams(filters({ keyword: '   ' })).q).toBeUndefined();
  });

  it('drops visibility unless the scope is workspace', () => {
    // Visibility is a workspace-only dimension. Sending it under `personal` (or
    // `all`) can match no row at all, which reads as "no devices" to an admin.
    expect(buildDeviceListParams(filters({ visibility: 'public' })).visibility).toBeUndefined();
    expect(
      buildDeviceListParams(filters({ scope: 'personal', visibility: 'public' })).visibility,
    ).toBeUndefined();
    expect(
      buildDeviceListParams(filters({ scope: 'workspace', visibility: 'public' })).visibility,
    ).toBe('public');
    // Multi-scope groups always hold a workspace member, so visibility applies.
    expect(
      buildDeviceListParams(filters({ scope: 'multi', visibility: 'private' })).visibility,
    ).toBe('private');
  });

  it('passes the multi-scope filter through to the group query', () => {
    expect(buildDeviceListParams(filters({ scope: 'multi' })).scope).toBe('multi');
  });

  it('passes through the three presence states, including unknown', () => {
    expect(buildDeviceListParams(filters({ online: 'online' })).online).toBe('online');
    expect(buildDeviceListParams(filters({ online: 'offline' })).online).toBe('offline');
    // `unknown` is a real filter value, not a synonym for offline.
    expect(buildDeviceListParams(filters({ online: 'unknown' })).online).toBe('unknown');
  });
});

describe('hasActiveDeviceFilters', () => {
  it('ignores whitespace-only keywords', () => {
    expect(hasActiveDeviceFilters(filters({ keyword: '   ' }))).toBe(false);
    expect(hasActiveDeviceFilters(filters({ keyword: 'x' }))).toBe(true);
  });

  it('counts every other filter', () => {
    expect(hasActiveDeviceFilters(filters({ scope: 'workspace' }))).toBe(true);
    expect(hasActiveDeviceFilters(filters({ online: 'unknown' }))).toBe(true);
    expect(hasActiveDeviceFilters(filters({ visibility: 'private' }))).toBe(true);
  });
});

describe('isDevicePagePartial', () => {
  it('is false without a presence filter', () => {
    // Presence narrowing is the only reason a page can come back short.
    expect(isDevicePagePartial(filters(), 5, 200)).toBe(false);
  });

  it('flags a short filtered page while total still counts every row', () => {
    expect(isDevicePagePartial(filters({ online: 'online' }), 3, 200)).toBe(true);
  });

  it('is false when the page is full or the result is smaller than a page', () => {
    expect(isDevicePagePartial(filters({ online: 'online' }), PAGE_SIZE, 200)).toBe(false);
    expect(isDevicePagePartial(filters({ online: 'online' }), 3, 3)).toBe(false);
  });
});

describe('device display helpers', () => {
  const base = {
    deviceId: 'dev-1',
    friendlyName: null,
    hostname: null,
  } as Pick<AdminDeviceSummary, 'deviceId' | 'friendlyName' | 'hostname'>;

  /** A personal row always carries its owner; the row key needs it. */
  const personal = {
    ...base,
    owner: { avatar: null, email: null, fullName: null, userId: 'user_1', username: null },
    scope: 'personal',
    workspace: null,
  } as AdminDeviceSummary;

  it('prefers the rename, then the hostname, then the id', () => {
    expect(deviceDisplayName({ ...base, friendlyName: 'Studio', hostname: 'mac-mini' })).toBe(
      'Studio',
    );
    expect(deviceDisplayName({ ...base, hostname: 'mac-mini' })).toBe('mac-mini');
    expect(deviceDisplayName(base)).toBe('dev-1');
  });

  it('shows the hostname as the secondary line only when the name was renamed', () => {
    expect(deviceSecondaryName({ ...base, friendlyName: 'Studio', hostname: 'mac-mini' })).toBe(
      'mac-mini',
    );
    expect(deviceSecondaryName({ ...base, hostname: 'mac-mini' })).toBe('dev-1');
  });

  it('names an owner by full name, then username, then email', () => {
    expect(
      ownerDisplayName({
        avatar: null,
        email: 'a@b.co',
        fullName: 'Ada',
        userId: 'u1',
        username: 'ada',
      }),
    ).toBe('Ada');
    expect(
      ownerDisplayName({
        avatar: null,
        email: 'a@b.co',
        fullName: null,
        userId: 'u1',
        username: 'ada',
      }),
    ).toBe('ada');
  });

  it('keys rows by (workspace, device) so a shared device appears twice', () => {
    const workspace = {
      ...base,
      scope: 'workspace',
      workspace: { name: 'Acme', workspaceId: 'ws-1' },
    } as AdminDeviceSummary;

    expect(deviceRowKey(personal)).toBe('personal:user_1::dev-1');
    expect(deviceRowKey(workspace)).toBe('ws-1::dev-1');
    expect(deviceRowKey(personal)).not.toBe(deviceRowKey(workspace));
  });

  it('keeps two owners apart when they pinned the same personal deviceId', () => {
    // `lh connect --device-id` pins an explicit id, so the "deviceId hashes in
    // the principal" assumption does not hold. A fixed `personal` placeholder
    // collapsed both rows into one React key and one detail cache entry.
    const bob = {
      ...personal,
      owner: { ...personal.owner, userId: 'user_2' },
    } as AdminDeviceSummary;

    expect(deviceRowKey(personal)).not.toBe(deviceRowKey(bob));
  });
});

describe('grouped rows', () => {
  const at = (iso: string) => new Date(iso);

  const member = (overrides: Partial<AdminDeviceGroupMember> = {}): AdminDeviceGroupMember => ({
    architecture: 'arm64',
    channelCount: 0,
    deviceId: 'personal-device',
    firstSeenAt: at('2026-10-01T00:00:00Z'),
    friendlyName: null,
    hostname: 'mac-mini',
    identitySource: 'machine-id',
    lastSeenAt: at('2026-11-30T10:00:00Z'),
    online: 'offline',
    ownerEmail: 'ada@example.com',
    ownerFullName: 'Ada Lovelace',
    ownerId: 'user_1',
    ownerUsername: 'ada',
    platform: 'darwin',
    scope: 'personal',
    sharedFromDeviceId: null,
    visibility: null,
    workspaceId: null,
    workspaceName: null,
    ...overrides,
  });

  const workspaceMember = (overrides: Partial<AdminDeviceGroupMember> = {}) =>
    member({
      deviceId: 'workspace-device',
      online: 'online',
      scope: 'workspace',
      sharedFromDeviceId: 'personal-device',
      visibility: 'private',
      workspaceId: 'ws_1',
      workspaceName: 'Acme',
      ...overrides,
    });

  const group = (overrides: Partial<AdminDeviceGroup> = {}): AdminDeviceGroup => ({
    architecture: 'arm64',
    architectureMixed: false,
    channelCount: 0,
    firstSeenAt: at('2026-10-01T00:00:00Z'),
    friendlyName: 'Studio',
    groupKey: 'g:opaque',
    groupKind: 'owner-machine',
    hostname: 'mac-mini',
    lastSeenAt: at('2026-11-30T10:00:00Z'),
    memberCount: 2,
    members: [member(), workspaceMember()],
    membersTruncated: false,
    multiScope: true,
    online: 'online',
    platform: 'darwin',
    platformMixed: false,
    scopes: ['personal', 'workspace'],
    ...overrides,
  });

  it('names a group by rename, hostname and falls back to the newest id', () => {
    expect(deviceGroupName(group())).toBe('Studio');
    expect(deviceGroupName(group({ friendlyName: null }))).toBe('mac-mini');
    expect(deviceGroupName(group({ friendlyName: null, hostname: null }))).toBe('mac-mini');
    expect(deviceGroupSecondaryName(group())).toBe('mac-mini');
    expect(deviceGroupSecondaryName(group({ friendlyName: null }))).toBe('personal-device');
  });

  it('lists every ownership once, personal first, and names the owner', () => {
    const ownerships = groupOwnerships(
      group({
        members: [
          // Newest workspace row first: ordering must still put personal first.
          workspaceMember({ deviceId: 'ws-device-2', workspaceId: 'ws_2', workspaceName: 'Beta' }),
          workspaceMember(),
          member(),
        ],
        memberCount: 3,
      }),
    );

    expect(ownerships.map((ownership) => ownership.label)).toEqual([
      'Ada Lovelace',
      'Beta',
      'Acme',
    ]);
    expect(ownerships[1].visibility).toBe('private');
    expect(ownerships[0].secondary).toBe('ada@example.com');
  });

  it('labels a workspace member by workspace name and a personal one by owner', () => {
    expect(memberDisplayName(workspaceMember())).toBe('mac-mini');
    expect(memberDisplayName(member({ friendlyName: 'Desk', hostname: 'mac-mini' }))).toBe('Desk');
  });

  it('joins a mixed platform list and never leaves an empty separator', () => {
    expect(deviceGroupPlatform(group())).toBe('macOS · arm64');
    expect(
      deviceGroupPlatform(
        group({
          members: [
            member(),
            workspaceMember({ platform: 'linux', architecture: 'x64' }),
          ],
        }),
      ),
    ).toBe('macOS · arm64 / Linux · x64');
    // Missing architecture is simply absent, not "macOS · ".
    expect(
      deviceGroupPlatform(group({ members: [member({ architecture: null })], platform: 'darwin' })),
    ).toBe('macOS');
  });

  it('opens the real member row, never the opaque group key', () => {
    expect(memberDetailHref(member())).toBe('/admin/devices/personal-device?ownerId=user_1');
    expect(memberDetailHref(workspaceMember())).toBe(
      '/admin/devices/workspace-device?workspaceId=ws_1',
    );
  });
});
