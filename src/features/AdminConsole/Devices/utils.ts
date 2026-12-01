import type {
  AdminDeviceGroup,
  AdminDeviceGroupMember,
  AdminDeviceListParams,
  AdminDeviceOnlineState,
  AdminDeviceScopeFilter,
  AdminDeviceSummary,
  AdminDeviceVisibility,
} from '@lobechat/types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

import { platformLabel } from './platformLabel';

// Keep the util self-contained: component tests and non-i18n entry points call
// it without the app's global dayjs setup.
dayjs.extend(relativeTime);

export const PAGE_SIZE = 20;

/**
 * Scope filter values.
 *
 * `multi` is the group-level value ("this machine has both a personal and a
 * workspace registration"); the list never shows it as a row scope, only as a
 * filter and as the overlap in the header counters.
 */
export type ScopeFilter = 'all' | AdminDeviceScopeFilter;
export type OnlineFilter = 'all' | AdminDeviceOnlineState;
export type VisibilityFilter = 'all' | AdminDeviceVisibility;

export interface DeviceFilterState {
  keyword: string;
  online: OnlineFilter;
  page: number;
  scope: ScopeFilter;
  visibility: VisibilityFilter;
}

export const DEFAULT_DEVICE_FILTERS: DeviceFilterState = {
  keyword: '',
  online: 'all',
  page: 1,
  scope: 'all',
  visibility: 'all',
};

/**
 * Turn the toolbar state into a request.
 *
 * Visibility only exists on workspace rows, so it is dropped unless the result
 * is guaranteed to hold workspace members (`workspace` or `multi`): sending it
 * under `personal` (or `all`) would either be ignored server-side or silently
 * hide every personal device, and a filter that looks applied but is not is
 * worse than no filter.
 */
export const buildDeviceListParams = (filters: DeviceFilterState): AdminDeviceListParams => {
  const keyword = filters.keyword.trim();

  return {
    online: filters.online === 'all' ? undefined : filters.online,
    page: filters.page,
    pageSize: PAGE_SIZE,
    q: keyword || undefined,
    scope: filters.scope === 'all' ? undefined : filters.scope,
    visibility:
      (filters.scope === 'workspace' || filters.scope === 'multi') &&
      filters.visibility !== 'all'
        ? filters.visibility
        : undefined,
  };
};

export const hasActiveDeviceFilters = (filters: DeviceFilterState) =>
  Boolean(filters.keyword.trim()) ||
  filters.scope !== 'all' ||
  filters.online !== 'all' ||
  filters.visibility !== 'all';

/**
 * Presence is applied AFTER the SQL page (the server checks the gateway live), so
 * an `online` filter can leave the returned page shorter than `pageSize` while
 * `total` still counts every row matching the SQL filters. The page says so
 * instead of looking like a broken last page.
 */
export const isDevicePagePartial = (
  filters: DeviceFilterState,
  shown: number,
  total: number,
): boolean =>
  Boolean(filters.online && filters.online !== 'all') && shown < Math.min(PAGE_SIZE, total);

/** Every absent value renders as this, never as `null` / `undefined`. */
export const EMPTY_VALUE = '—';

export const detailValue = (value: string | null | undefined) => value || EMPTY_VALUE;

export const formatRelative = (value: Date | string | null | undefined) =>
  value ? dayjs(value).fromNow() : EMPTY_VALUE;

export const formatAbsolute = (value: Date | string | null | undefined) =>
  value ? dayjs(value).format('YYYY-MM-DD HH:mm:ss') : EMPTY_VALUE;

/**
 * A device's display name. `friendlyName` is what the user renamed it to, so the
 * rename wins over the machine's own `hostname`; `deviceId` is the last resort so
 * a row always renders something identifiable.
 */
export const deviceDisplayName = (
  device: Pick<AdminDeviceSummary, 'deviceId' | 'friendlyName' | 'hostname'>,
) => device.friendlyName || device.hostname || device.deviceId;

/** Secondary line under the name: hostname when renamed, else the device id. */
export const deviceSecondaryName = (
  device: Pick<AdminDeviceSummary, 'deviceId' | 'friendlyName' | 'hostname'>,
) => (device.friendlyName && device.hostname ? device.hostname : device.deviceId);

export const ownerDisplayName = (owner: AdminDeviceSummary['owner']) =>
  owner.fullName || owner.username || owner.email || '—';

export const ownerSecondaryName = (owner: AdminDeviceSummary['owner']) =>
  owner.email ?? (owner.username ? `@${owner.username}` : '—');

/**
 * A row's identity, matching the database's unique key: `(workspaceId,
 * deviceId)` for workspace enrollments, `(userId, deviceId)` for personal rows.
 *
 * `deviceId` alone is not unique — it normally hashes in the principal, but
 * `lh connect --device-id` pins an explicit id, so two owners can legitimately
 * hold the same one. Keying personal rows by a fixed `personal` placeholder
 * collapsed them into one React key (and one cache entry).
 */
export const deviceRowKey = (device: AdminDeviceSummary) =>
  device.workspace
    ? `${device.workspace.workspaceId}::${device.deviceId}`
    : `personal:${device.owner.userId}::${device.deviceId}`;

/**
 * What the drawer needs to open a row: the pool that owns it plus the id.
 *
 * The id alone is ambiguous in both directions — a workspace enrollment and a
 * personal device can share it, and so can two owners' personal devices — so
 * the drawer is addressed by the same pair the row is.
 */
export interface DeviceSelection {
  deviceId: string;
  /** Owner of a personal row; `null` for workspace rows (they have no owner key). */
  ownerId: string | null;
  workspaceId: string | null;
}

export const deviceSelection = (device: AdminDeviceSummary): DeviceSelection => ({
  deviceId: device.deviceId,
  ownerId: device.workspace ? null : device.owner.userId || null,
  workspaceId: device.workspace?.workspaceId ?? null,
});

// ── grouped rows (one row = one machine as its owner sees it) ─────────────

/**
 * React key of a grouped row.
 *
 * `groupKey` is the server's opaque handle for `(owner, machine)`: it already
 * keeps two accounts registering the same physical machine apart, so the UI
 * must key by it and never by hostname / platform.
 */
export const deviceGroupKey = (group: AdminDeviceGroup) => group.groupKey;

/** The machine's display name: newest rename, then newest hostname, then id. */
export const deviceGroupName = (group: AdminDeviceGroup) =>
  group.friendlyName ||
  group.hostname ||
  group.members[0]?.friendlyName ||
  group.members[0]?.hostname ||
  group.members[0]?.deviceId ||
  group.groupKey;

/**
 * Secondary line under the group name: the hostname when the machine was
 * renamed, else the newest member's device id.
 */
export const deviceGroupSecondaryName = (group: AdminDeviceGroup) =>
  group.friendlyName && group.hostname
    ? group.hostname
    : (group.members[0]?.deviceId ?? group.groupKey);

/**
 * Platform line for a group. Members of one machine can disagree (a machine
 * that ran an older client without `architecture`, or a dual-boot), so a mixed
 * group lists the distinct values instead of silently picking one.
 *
 * `platformLabel` drops an absent architecture entirely, which keeps a missing
 * value from turning into a dangling " · " separator.
 */
export const deviceGroupPlatform = (group: AdminDeviceGroup) => {
  const labels = [
    ...new Set(
      group.members
        .map((member) => platformLabel(member.platform, member.architecture))
        .filter((label): label is string => Boolean(label)),
    ),
  ];

  if (labels.length > 1) return labels.join(' / ');

  return labels[0] ?? platformLabel(group.platform, group.architecture);
};

export interface GroupOwnership {
  /** Deduplication key: one entry per personal owner / workspace. */
  key: string;
  kind: 'personal' | 'workspace';
  /** Personal → the owner; workspace → the workspace name. */
  label: string;
  /** The newest member behind this ownership; its row identity opens details. */
  member: AdminDeviceGroupMember;
  /** Secondary line: the owner's email / handle; workspace has none. */
  secondary: string | null;
  visibility: AdminDeviceVisibility | null;
}

/**
 * Every ownership of one machine, newest first, deduplicated.
 *
 * A group can hold several rows for the same workspace only through legacy
 * data, and one personal row; the row renders each ownership once. Ordering:
 * personal first, then workspaces by the newest member, so the "owner" reads
 * before the shares.
 */
export const groupOwnerships = (group: AdminDeviceGroup): GroupOwnership[] => {
  const seen = new Set<string>();
  const ownerships: GroupOwnership[] = [];

  for (const member of group.members) {
    const key =
      member.scope === 'personal'
        ? `personal:${member.ownerId}`
        : `workspace:${member.workspaceId ?? ''}`;
    if (seen.has(key)) continue;

    seen.add(key);
    ownerships.push({
      kind: member.scope,
      key,
      label: memberOwnershipName(member),
      member,
      secondary:
        member.scope === 'personal'
          ? (member.ownerEmail ?? (member.ownerUsername ? `@${member.ownerUsername}` : null))
          : null,
      visibility: member.scope === 'workspace' ? member.visibility : null,
    });
  }

  return ownerships.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'personal' ? -1 : 1));
};

/** Personal → the owner's display name; workspace → the workspace name. */
export const memberOwnershipName = (member: AdminDeviceGroupMember) =>
  member.scope === 'workspace'
    ? (member.workspaceName || member.workspaceId || EMPTY_VALUE)
    : member.ownerFullName ||
      member.ownerUsername ||
      member.ownerEmail ||
      // Older payloads predate the display fields; the id still names the row.
      member.ownerId ||
      EMPTY_VALUE;

export const memberDisplayName = (member: AdminDeviceGroupMember) =>
  member.friendlyName || member.hostname || member.deviceId;

export const memberSecondaryName = (member: AdminDeviceGroupMember) =>
  member.friendlyName && member.hostname ? member.hostname : member.deviceId;

/**
 * Detail-page address of one group member: the real row identity, never the
 * group key. A personal row needs its `ownerId` (device ids can be pinned and
 * collide across owners); a workspace row needs its `workspaceId`.
 */
export const memberTarget = (member: AdminDeviceGroupMember) =>
  member.scope === 'workspace'
    ? { deviceId: member.deviceId, ownerId: null, workspaceId: member.workspaceId }
    : { deviceId: member.deviceId, ownerId: member.ownerId || null, workspaceId: null };

/** Route + query of the existing single-device detail page. */
export const memberDetailHref = (member: AdminDeviceGroupMember) => {
  const target = memberTarget(member);
  const params = new URLSearchParams();
  if (target.ownerId) params.set('ownerId', target.ownerId);
  if (target.workspaceId) params.set('workspaceId', target.workspaceId);

  const query = params.toString();

  return `/admin/devices/${encodeURIComponent(target.deviceId)}${query ? `?${query}` : ''}`;
};

/** How many ownerships the row shows before folding the rest into `+N`. */
export const VISIBLE_OWNERSHIPS = 2;
