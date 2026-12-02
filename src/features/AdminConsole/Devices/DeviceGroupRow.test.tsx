/**
 * @vitest-environment happy-dom
 */
import type { AdminDeviceGroup, AdminDeviceGroupMember } from '@lobechat/types';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import DeviceGroupRow from './DeviceGroupRow';

vi.mock('@/components/Avatar', () => ({
  // The label is rendered next to the avatar by the row itself; repeating it
  // here would make every ownership name match twice.
  default: () => <span data-testid={'avatar'} />,
}));

vi.mock('@/styles/density', () => ({
  useDensityTokens: () => ({ listRowHeight: 56 }),
}));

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
  online: 'online',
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
    online: 'offline',
    scope: 'workspace',
    sharedFromDeviceId: 'personal-device',
    visibility: 'public',
    workspaceId: 'ws_1',
    workspaceName: 'Acme',
    ...overrides,
  });

const group = (overrides: Partial<AdminDeviceGroup> = {}): AdminDeviceGroup => ({
  architecture: 'arm64',
  architectureMixed: false,
  channelCount: 0,
  firstSeenAt: at('2026-10-01T00:00:00Z'),
  friendlyName: null,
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

describe('DeviceGroupRow', () => {
  it('renders one merged row with personal and workspace ownerships', () => {
    render(<DeviceGroupRow group={group()} onOpenMember={vi.fn()} onRemoveMember={vi.fn()} />);

    // Device cell: name + platform, no dangling separator.
    expect(screen.getByText('mac-mini')).toBeInTheDocument();
    expect(screen.getByText('personal-device · macOS · arm64')).toBeInTheDocument();
    // Ownership column names the owner and the workspace, with a visibility badge.
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('devices.visibility.public')).toBeInTheDocument();
    // Scope column aggregates both scopes instead of a single value.
    expect(screen.getByText('devices.scope.personal')).toBeInTheDocument();
    expect(screen.getByText('devices.scope.workspace')).toBeInTheDocument();
    expect(screen.getByText('devices.group.members')).toBeInTheDocument();
  });

  it('folds ownerships beyond the visible two into +N', () => {
    render(
      <DeviceGroupRow
        group={group({
          memberCount: 3,
          members: [
            member(),
            workspaceMember(),
            workspaceMember({
              deviceId: 'workspace-device-2',
              workspaceId: 'ws_2',
              workspaceName: 'Beta',
            }),
          ],
        })}
        onOpenMember={vi.fn()}
        onRemoveMember={vi.fn()}
      />,
    );

    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
    expect(screen.getByText('devices.ownership.more')).toBeInTheDocument();
  });

  it('expands the members and opens the real row behind each one', () => {
    const onOpenMember = vi.fn();
    const { container } = render(
      <DeviceGroupRow group={group()} onOpenMember={onOpenMember} onRemoveMember={vi.fn()} />,
    );

    expect(container.querySelectorAll('[aria-label="devices.member.open"]')).toHaveLength(0);

    fireEvent.click(screen.getByLabelText('mac-mini'));

    const memberRows = container.querySelectorAll('[aria-label="devices.member.open"]');
    expect(memberRows).toHaveLength(2);

    fireEvent.click(memberRows[1]);
    expect(onOpenMember).toHaveBeenCalledTimes(1);
    expect(onOpenMember.mock.calls[0][0]).toMatchObject({
      deviceId: 'workspace-device',
      scope: 'workspace',
      workspaceId: 'ws_1',
    });
  });

  it('offers a separate removal action for each registration', () => {
    const onRemoveMember = vi.fn();
    render(
      <DeviceGroupRow group={group()} onOpenMember={vi.fn()} onRemoveMember={onRemoveMember} />,
    );

    fireEvent.click(screen.getByLabelText('mac-mini'));
    const removeActions = screen.getAllByLabelText('devices.member.remove');
    fireEvent.click(removeActions[1]);

    expect(onRemoveMember).toHaveBeenCalledTimes(1);
    expect(onRemoveMember).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'workspace-device',
        scope: 'workspace',
        workspaceId: 'ws_1',
      }),
    );
  });

  it('keeps two accounts using the same physical machine on two rows', () => {
    // Both groups report the same hostname and platform. The UI must not merge
    // them: the server already kept them apart by owner, and only its groupKey
    // decides row identity.
    render(
      <>
        <DeviceGroupRow
          group={group({ groupKey: 'g:alice' })}
          onOpenMember={vi.fn()}
          onRemoveMember={vi.fn()}
        />
        <DeviceGroupRow
          group={group({
            groupKey: 'g:bob',
            memberCount: 1,
            members: [
              member({
                deviceId: 'bob-device',
                ownerFullName: 'Bob Stone',
                ownerId: 'user_2',
              }),
            ],
            multiScope: false,
            scopes: ['personal'],
          })}
          onOpenMember={vi.fn()}
          onRemoveMember={vi.fn()}
        />
      </>,
    );

    expect(screen.getAllByLabelText('mac-mini')).toHaveLength(2);
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Bob Stone')).toBeInTheDocument();
  });

  it('renders the three presence states without folding unknown into offline', () => {
    render(
      <>
        <DeviceGroupRow
          group={group({ groupKey: 'g:on', online: 'online' })}
          onOpenMember={vi.fn()}
        />
        <DeviceGroupRow
          group={group({ groupKey: 'g:off', online: 'offline' })}
          onOpenMember={vi.fn()}
          onRemoveMember={vi.fn()}
        />
        <DeviceGroupRow
          group={group({ groupKey: 'g:unknown', online: 'unknown' })}
          onOpenMember={vi.fn()}
          onRemoveMember={vi.fn()}
        />
      </>,
    );

    expect(screen.getByText('devices.online.online')).toBeInTheDocument();
    expect(screen.getByText('devices.online.offline')).toBeInTheDocument();
    expect(screen.getByText('devices.online.unknown')).toBeInTheDocument();
  });
});
