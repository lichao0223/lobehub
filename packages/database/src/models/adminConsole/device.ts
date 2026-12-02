import { createHash } from 'node:crypto';

import type {
  AdminDeviceGroup,
  AdminDeviceGroupMember,
  AdminDeviceListParams,
  AdminDeviceSummary,
  AdminDeviceVisibility,
} from '@lobechat/types';
import { ADMIN_DEVICE_GROUP_MEMBER_CAP } from '@lobechat/types';
import { and, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';

import { devices, users, workspaces } from '../../schemas';

/**
 * Columns shared by the admin device list and detail reads.
 *
 * This is the privacy boundary at the SQL layer, and it is asymmetric on
 * purpose: the LIST never selects a filesystem path (`defaultCwd`,
 * `workingDirs`, deprecated `recentCwds`) or the raw `metadata` column, so
 * paging the whole deployment cannot sweep every owner's paths into one
 * response. The DETAIL read adds exactly `defaultCwd` + `workingDirs` because
 * the console detail page mirrors the owner's own device page; `recentCwds`
 * stays unread (deprecated), and metadata is projected key by key.
 */
export const adminDeviceSelection = {
  architecture: devices.architecture,
  deviceId: devices.deviceId,
  firstSeenAt: devices.firstSeenAt,
  friendlyName: devices.friendlyName,
  hostname: devices.hostname,
  identitySource: devices.identitySource,
  lastSeenAt: devices.lastSeenAt,
  ownerAvatar: users.avatar,
  ownerEmail: users.email,
  ownerFullName: users.fullName,
  ownerId: users.id,
  ownerUsername: users.username,
  platform: devices.platform,
  sharedFromDeviceId: devices.sharedFromDeviceId,
  visibility: devices.visibility,
  workspaceId: devices.workspaceId,
  workspaceName: workspaces.name,
  workspaceSlug: workspaces.slug,
};

type AdminDeviceRow = {
  architecture: string | null;
  deviceId: string;
  firstSeenAt: Date;
  friendlyName: string | null;
  hostname: string | null;
  identitySource: string;
  lastSeenAt: Date;
  ownerAvatar: string | null;
  ownerEmail: string | null;
  ownerFullName: string | null;
  ownerId: string | null;
  ownerUsername: string | null;
  platform: string | null;
  sharedFromDeviceId: string | null;
  visibility: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  workspaceSlug: string | null;
};

/**
 * Map one joined device row to the admin list shape.
 *
 * Presence (`online`, `channelCount`) is live gateway state that lives outside
 * this table, so the model answers `unknown` / `0`; the admin interface layer
 * overwrites both after probing the gateway. Never a boolean: "gateway
 * unreachable" must stay distinguishable from "device offline".
 */
export const toAdminDeviceSummary = (row: AdminDeviceRow): AdminDeviceSummary => ({
  architecture: row.architecture,
  channelCount: 0,
  deviceId: row.deviceId,
  firstSeenAt: row.firstSeenAt,
  friendlyName: row.friendlyName,
  hostname: row.hostname,
  identitySource: row.identitySource,
  lastSeenAt: row.lastSeenAt,
  online: 'unknown',
  owner: {
    avatar: row.ownerAvatar,
    email: row.ownerEmail,
    fullName: row.ownerFullName,
    userId: row.ownerId ?? '',
    username: row.ownerUsername,
  },
  platform: row.platform,
  scope: row.workspaceId ? 'workspace' : 'personal',
  sharedFromDeviceId: row.sharedFromDeviceId,
  // Personal rows are implicitly private to their owner, so the column value
  // is not surfaced for them (see `AdminDeviceVisibility`).
  visibility: row.workspaceId ? (row.visibility as AdminDeviceVisibility | null) : null,
  workspace: row.workspaceId
    ? {
        // FK cascade removes the device with its workspace, so a missing name
        // is only reachable through a mid-transaction read.
        name: row.workspaceName ?? row.workspaceId,
        slug: row.workspaceSlug ?? undefined,
        workspaceId: row.workspaceId,
      }
    : null,
});

/**
 * The owner-scoped machine key (CUST-010, ADMIN_CONSOLE_DESIGN.md §17.11).
 *
 * `'u:' || user_id || ':' || COALESCE(owner_personal_device_id, device_id)`
 *
 * A personal row contributes its own `device_id` — which is
 * `sha256(machineId | userId | salt)`, i.e. already "this machine, for this
 * owner". A workspace enrollment contributes the personal id of the owner who
 * enrolled it (`owner_personal_device_id`). The `user_id` prefix is what keeps
 * two accounts registering the same physical machine in two groups: this is a
 * per-owner key, not a machine fingerprint, so the console never gains the
 * ability to correlate accounts.
 *
 * Stays inside SQL. It is never projected into a response; the list exposes the
 * peppered, non-addressable {@link toOpaqueGroupKey} instead.
 */
export const deviceGroupKeySql = sql<string>`('u:' || ${devices.userId} || ':' || coalesce(${devices.ownerPersonalDeviceId}, ${devices.deviceId}))`;

/**
 * Pepper for the opaque `groupKey`. An env override keeps two deployments from
 * producing comparable handles; without it the value is still a one-way hash,
 * it just stops being deployment-independent.
 */
const groupKeyPepper = () => process.env.ADMIN_DEVICE_GROUP_PEPPER ?? 'lobehub-admin-device-group';

/** `'g:' + sha256(group_key | PEPPER).slice(0, 24)` — not reversible, not queryable. */
const toOpaqueGroupKey = (groupKey: string) =>
  `g:${createHash('sha256').update(`${groupKey}|${groupKeyPepper()}`).digest('hex').slice(0, 24)}`;

/** A row read back for grouping: the shared projection plus the two key columns. */
export type AdminDeviceGroupRow = AdminDeviceRow & {
  groupKey: string;
  ownerPersonalDeviceId: string | null;
};

const newestFirst = (a: AdminDeviceGroupRow, b: AdminDeviceGroupRow) =>
  b.lastSeenAt.getTime() - a.lastSeenAt.getTime() || a.deviceId.localeCompare(b.deviceId);

/** Distinct non-empty values; `null`/`''` never count towards "mixed". */
const distinctValues = (values: (string | null)[]) =>
  new Set(values.filter((value): value is string => !!value));

/**
 * One row as a group member.
 *
 * `online` / `channelCount` are live gateway state that lives outside this
 * table, so the model answers `unknown` / `0` and the admin interface layer
 * overwrites both after probing. `ownerPersonalDeviceId` is dropped here on
 * purpose: it is grouping input, never output.
 */
const toGroupMember = (row: AdminDeviceGroupRow): AdminDeviceGroupMember => ({
  architecture: row.architecture,
  channelCount: 0,
  deviceId: row.deviceId,
  firstSeenAt: row.firstSeenAt,
  friendlyName: row.friendlyName,
  hostname: row.hostname,
  identitySource: row.identitySource,
  lastSeenAt: row.lastSeenAt,
  online: 'unknown',
  ownerAvatar: row.ownerAvatar,
  ownerEmail: row.ownerEmail,
  ownerFullName: row.ownerFullName,
  ownerId: row.ownerId ?? '',
  ownerUsername: row.ownerUsername,
  platform: row.platform,
  scope: row.workspaceId ? 'workspace' : 'personal',
  visibility: row.workspaceId ? (row.visibility as AdminDeviceVisibility | null) : null,
  workspaceId: row.workspaceId,
  workspaceName: row.workspaceId ? (row.workspaceName ?? row.workspaceId) : null,
});

/**
 * Aggregate one group's rows (CUST-010 §17.11).
 *
 * Presence is `online > unknown > offline`: one online member makes the machine
 * online, and `unknown` is never folded into `offline`. Platform / architecture
 * take the newest member's value and flag `*Mixed` when members disagree;
 * hostname / friendlyName prefer the newest non-empty friendly name, then the
 * newest non-empty hostname.
 */
export const toAdminDeviceGroup = (
  groupKey: string,
  memberCount: number,
  rows: AdminDeviceGroupRow[],
): AdminDeviceGroup => {
  const sorted = [...rows].sort(newestFirst);
  const newest = sorted[0];
  const platforms = distinctValues(rows.map((row) => row.platform));
  const architectures = distinctValues(rows.map((row) => row.architecture));
  const members = sorted.slice(0, ADMIN_DEVICE_GROUP_MEMBER_CAP).map(toGroupMember);
  const scopes = [...new Set(members.map((member) => member.scope))].sort();

  return {
    architecture: newest.architecture,
    architectureMixed: architectures.size > 1,
    // Filled in by the interface layer once the gateway answered; the model
    // never invents presence, and 0 online members means 0 channels.
    channelCount: 0,
    firstSeenAt: rows.reduce(
      (earliest, row) => (row.firstSeenAt < earliest ? row.firstSeenAt : earliest),
      rows[0].firstSeenAt,
    ),
    friendlyName:
      sorted.find((row) => row.friendlyName)?.friendlyName ??
      sorted.find((row) => row.hostname)?.hostname ??
      null,
    groupKey: toOpaqueGroupKey(groupKey),
    groupKind: rows.some((row) => row.identitySource === 'managed-cloud-device')
      ? 'managed'
      : rows.length > 1 || rows.some((row) => row.ownerPersonalDeviceId)
        ? 'owner-machine'
        : 'singleton',
    hostname: sorted.find((row) => row.hostname)?.hostname ?? null,
    lastSeenAt: newest.lastSeenAt,
    memberCount,
    members,
    membersTruncated: memberCount > members.length,
    multiScope: scopes.length === 2,
    online: 'unknown',
    platform: newest.platform,
    platformMixed: platforms.size > 1,
    scopes,
  };
};

/**
 * Admin list filter over `devices`, joined with `users` / `workspaces`.
 *
 * No workspace or owner scoping: the administrator sees the whole deployment,
 * including other members' `private` workspace enrollments — that is the point
 * of the console view and the opposite of `DeviceModel.queryPersonal`.
 *
 * Every condition here is MEMBER-level: it decides which groups are hit, and
 * the page then returns each hit group in full (CUST-010 §3.5). `scope: 'multi'`
 * is the one group-level predicate and lives in the `HAVING` clause instead.
 *
 * `params.online` is intentionally not translated to SQL: presence is live
 * gateway state, so the interface layer narrows it after probing.
 */
export const adminDeviceWhere = (params: AdminDeviceListParams) => {
  const keyword = params.q?.trim();

  const conditions = [
    keyword
      ? or(
          ilike(devices.friendlyName, `%${keyword}%`),
          ilike(devices.hostname, `%${keyword}%`),
          ilike(users.username, `%${keyword}%`),
          ilike(users.fullName, `%${keyword}%`),
          ilike(users.email, `%${keyword}%`),
          ilike(workspaces.name, `%${keyword}%`),
        )
      : undefined,
    params.scope === 'personal' ? isNull(devices.workspaceId) : undefined,
    params.scope === 'workspace' ? isNotNull(devices.workspaceId) : undefined,
    params.workspaceId ? eq(devices.workspaceId, params.workspaceId) : undefined,
    // Personal rows carry the column default ('private') in storage but no
    // visibility dimension in the API, so a visibility filter must narrow to
    // workspace enrollments only.
    params.visibility
      ? and(isNotNull(devices.workspaceId), eq(devices.visibility, params.visibility))
      : undefined,
    params.platform ? eq(devices.platform, params.platform) : undefined,
  ].filter(Boolean);

  return conditions.length > 0 ? and(...conditions) : undefined;
};
