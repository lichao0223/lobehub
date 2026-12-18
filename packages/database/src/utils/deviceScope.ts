import { and, eq, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';

import { devices, workspaceMembers } from '../schemas';
import { buildWorkspaceWhere, normalizeWorkspaceId } from './workspace';

/**
 * The `devices` rows a caller may act on AS A DEVICE.
 *
 * Device scoping is not content scoping: a machine shared to one of the
 * caller's workspaces stays reachable from their personal context, because the
 * gateway routes by the principal the device was enrolled under
 * (`resolveWorkspaceDeviceScope` + `findEnrollmentsWithCallerRole`). Reading
 * such a device row from a personal project is therefore legitimate.
 *
 * - personal context: the caller's own personal rows, plus workspace rows of
 *   the workspaces they are an ACTIVE member of that are shared (`public`) or
 *   were enrolled by them. Same rule as
 *   `apps/server/src/routers/lambda/device/procedures.ts`
 *   `resolveWorkspaceDeviceScope`; a device that resolver routes must also be
 *   readable here, and neither may widen to "this deviceId exists somewhere".
 * - workspace context: that workspace's visible rows only (unchanged,
 *   `buildWorkspaceWhere`), since another workspace's machines are unreachable
 *   for that workspace's runs.
 *
 * Pass `deviceId` to scope to one gateway id; omit it to admit every row the
 * caller may use (for joining a table that already carries a row reference).
 */
export const deviceScopeWhere = (
  ctx: { userId: string; workspaceId?: string | null },
  deviceId?: string,
): SQL => {
  const workspaceId = normalizeWorkspaceId(ctx.workspaceId);

  if (workspaceId) {
    return and(
      buildWorkspaceWhere({ userId: ctx.userId, workspaceId }, devices),
      deviceId ? eq(devices.deviceId, deviceId) : undefined,
    ) as SQL;
  }

  return and(
    deviceId ? eq(devices.deviceId, deviceId) : undefined,
    or(
      and(eq(devices.userId, ctx.userId), isNull(devices.workspaceId)),
      and(
        isNotNull(devices.workspaceId),
        // An ACTIVE membership, so a removed member loses the row with it.
        sql`EXISTS (SELECT 1 FROM ${workspaceMembers} WHERE ${workspaceMembers.workspaceId} = ${devices.workspaceId} AND ${workspaceMembers.userId} = ${ctx.userId} AND ${workspaceMembers.deletedAt} IS NULL)`,
        or(eq(devices.visibility, 'public'), eq(devices.userId, ctx.userId)),
      ),
    ),
  ) as SQL;
};

/**
 * The workspace enrollment a PERSONAL-context call should address for a
 * `deviceId`, or `undefined` to stay on the personal principal.
 *
 * The ordering is the gateway's: the caller's own enrollment first (they
 * enrolled that machine), then the most recently seen, then by workspace id so
 * the answer is stable. Rows the caller cannot use — another member's private
 * enrollment, or a membership that is gone — never qualify.
 *
 * This is a selection over `DeviceModel.findEnrollmentsWithCallerRole` rows and
 * the one place that rule is written; `resolveWorkspaceDeviceScope`
 * (`apps/server/src/routers/lambda/device/procedures.ts`) and every caller that
 * needs the device's principal go through it, so a device the gateway routes
 * is also a device the server can read.
 */
export const pickPersonalScopeEnrollment = <
  T extends {
    lastSeenAt: Date;
    userId: string;
    visibility: 'private' | 'public';
    workspaceId: string | null;
    workspaceRole: string | null;
  },
>(
  rows: T[],
  callerUserId: string,
): T | undefined =>
  rows
    .filter(
      (row) =>
        row.workspaceId &&
        row.workspaceRole &&
        (row.visibility === 'public' || row.userId === callerUserId),
    )
    .sort(
      (a, b) =>
        Number(b.userId === callerUserId) - Number(a.userId === callerUserId) ||
        b.lastSeenAt.getTime() - a.lastSeenAt.getTime() ||
        (a.workspaceId ?? '').localeCompare(b.workspaceId ?? ''),
    )[0];
