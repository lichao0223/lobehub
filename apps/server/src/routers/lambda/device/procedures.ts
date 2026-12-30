import type { LobeChatDatabase } from '@lobechat/database';
import { isHiddenBrainDevice } from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { recordDeviceOperation } from '@/business/server/deviceOperationAudit';
import {
  type WorkspaceRole,
  wsCompatProcedure,
} from '@/business/server/trpc-middlewares/workspaceAuth';
import { DeviceModel } from '@/database/models/device';
import { WorkspaceModel } from '@/database/models/workspace';
import { pickPersonalScopeEnrollment } from '@/database/utils/deviceScope';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { afterUnscoped } from '@/server/utils/scheduleAfterResponse';

import { assertWorkspaceDeviceVisible } from '../deviceWorkspaceGuard';
import { HIDDEN_BRAIN_OPERABLE_REFUSAL } from './guards';
import { deviceOperationRecordOf, isAuditedDeviceOperation } from './operationAudit';

/** Roles a resolved membership may carry; anything else fails closed. */
const WORKSPACE_ROLES: ReadonlySet<string> = new Set(['admin', 'member', 'owner', 'viewer']);

/**
 * Procedures that write the caller's OWN personal row from a machine-reported
 * identity. They stay usable for a `deviceId` whose workspace enrollment
 * belongs to someone else — registering the same physical machine personally,
 * or updating its reported info, is legitimate and touches no workspace row.
 */
const PERSONAL_ROW_WRITERS: ReadonlySet<string> = new Set(['register', 'updateDeviceInfo']);

/** The workspace-header refusal, reused so a personal-context refusal reads the same. */
const notAWorkspaceMember = () =>
  new TRPCError({
    cause: { data: { code: 'NOT_A_WORKSPACE_MEMBER' } },
    code: 'FORBIDDEN',
    message: 'NOT_A_WORKSPACE_MEMBER',
  });

/**
 * A personal-context call named a `deviceId`: resolve it to the workspace whose
 * identity owns it, so every downstream dispatch (gateway RPC, tunnel token, run
 * header) is addressed as that workspace's member instead of the personal
 * principal — the machine has no personal connection, only a `workspace:<id>`
 * one.
 *
 * One query (`findEnrollmentsWithCallerRole`) covers the personal row, every
 * workspace enrollment and the caller's active role, so this adds no per-
 * workspace lookup. Returns `undefined` when the call stays personal (the
 * caller's own personal row wins, or the id is unknown).
 */
export const resolveWorkspaceDeviceScope = async (
  ctx: { serverDB: LobeChatDatabase; userId: string },
  deviceId: string,
  path: string,
): Promise<{ role: WorkspaceRole; workspaceId: string } | undefined> => {
  const rows = await new DeviceModel(ctx.serverDB, ctx.userId).findEnrollmentsWithCallerRole(
    deviceId,
  );

  // A personal row is the caller's own machine under the personal principal;
  // personal-scope procedures keep operating it exactly as before.
  if (rows.some((row) => !row.workspaceId && row.userId === ctx.userId)) return undefined;

  const accessible = pickPersonalScopeEnrollment(rows, ctx.userId);

  if (accessible) {
    if (!WORKSPACE_ROLES.has(accessible.workspaceRole!)) throw notAWorkspaceMember();
    return {
      // A legacy co-owner row counts as an admin, exactly like
      // `getActiveWorkspaceMembershipRole`.
      role:
        accessible.workspaceRole === 'owner' && accessible.workspacePrimaryOwnerId !== ctx.userId
          ? 'admin'
          : (accessible.workspaceRole as WorkspaceRole),
      workspaceId: accessible.workspaceId!,
    };
  }

  // The id belongs to a workspace the caller cannot see — never joined, removed,
  // or another member's private device. Refuse with the workspace guard's
  // generic answer: it names neither the workspace nor the owner, so the three
  // cases stay indistinguishable.
  const operation = path.slice(path.lastIndexOf('.') + 1);
  if (rows.some((row) => row.workspaceId) && !PERSONAL_ROW_WRITERS.has(operation)) {
    throw notAWorkspaceMember();
  }

  return undefined;
};

// Workspace-aware (compat): with an `X-Workspace-Id` header the device list also
// surfaces the workspace's shared devices; without it, the personal path is
// unchanged (`ctx.workspaceId === undefined`) EXCEPT that a named `deviceId`
// belonging to a workspace is resolved to that workspace (see
// `resolveWorkspaceDeviceScope`), so the private settings page can operate a
// workspace device the caller may see without entering the workspace.
//
// The header is a claim, so `wsCompatProcedure` verifies it: a caller who is not
// an active member of that workspace gets a FORBIDDEN before any device row,
// gateway pool or workspace model is touched. It also fills `ctx.workspaceRole`,
// which the device edit/operate gates read.
//
// Every route below that takes a `deviceId` input also passes:
// - the workspace visibility gate (`assertWorkspaceDeviceVisible`), and
// - the hidden coding-plan Brain lockdown (`isHiddenBrainDevice`), so no
//   read-only file/git/info query or registration edit can target a Brain node.
export const deviceProcedure = wsCompatProcedure.use(serverDatabase).use(async (opts) => {
  const { ctx } = opts;
  const raw = (await opts.getRawInput()) as { deviceId?: unknown } | undefined;
  const inputDeviceId = typeof raw?.deviceId === 'string' ? raw.deviceId : undefined;

  let workspaceId = ctx.workspaceId ?? undefined;
  let workspaceRole = ctx.workspaceRole as WorkspaceRole | undefined;

  // A `deviceId` in a personal-context call (no workspace header): refuse a
  // hidden coding-plan Brain node before the workspace resolution or any route
  // touches the machine, and hand the row to the guards so they do not look it
  // up again. A workspace device is covered by `assertWorkspaceDeviceVisible` /
  // `assertDeviceOperable`.
  let prefetchedPersonalDevice:
    | {
        deviceId: string;
        row: Awaited<ReturnType<DeviceModel['findPersonalByDeviceId']>>;
      }
    | undefined;

  if (!workspaceId && inputDeviceId) {
    const personalDeviceModel = new DeviceModel(ctx.serverDB, ctx.userId);
    if (typeof personalDeviceModel.findPersonalByDeviceId === 'function') {
      const row = await personalDeviceModel.findPersonalByDeviceId(inputDeviceId);
      if (row && isHiddenBrainDevice(row)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: HIDDEN_BRAIN_OPERABLE_REFUSAL });
      }
      prefetchedPersonalDevice = { deviceId: inputDeviceId, row };
    }
  }

  if (workspaceId) {
    if (inputDeviceId) {
      await assertWorkspaceDeviceVisible(
        new DeviceModel(ctx.serverDB, ctx.userId, workspaceId),
        inputDeviceId,
      );
    }
  } else if (inputDeviceId) {
    const resolved = await resolveWorkspaceDeviceScope(ctx, inputDeviceId, opts.path);
    if (resolved) {
      workspaceId = resolved.workspaceId;
      workspaceRole = resolved.role;
      // It runs as that workspace's device, not as a personal row.
      prefetchedPersonalDevice = undefined;
    }
  }

  const deviceModel = new DeviceModel(ctx.serverDB, ctx.userId, workspaceId);
  const workspaceModel = new WorkspaceModel(ctx.serverDB, ctx.userId);

  const result = await opts.next({
    ctx: {
      deviceModel,
      prefetchedPersonalDevice,
      userId: ctx.userId,
      workspaceId,
      workspaceModel,
      workspaceRole,
    },
  });

  if (result.ok && isAuditedDeviceOperation(opts.path)) {
    const record = deviceOperationRecordOf({
      input: await opts.getRawInput(),
      operation: opts.path,
      userId: ctx.userId,
      workspaceId,
    });
    if (record) afterUnscoped(() => recordDeviceOperation(record));
  }

  return result;
});
