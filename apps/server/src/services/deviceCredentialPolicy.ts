import type { LobeChatDatabase } from '@lobechat/database';
import { requiresIsolatedWorktree } from '@lobechat/types';

import { DeviceModel } from '@/database/models/device';

export interface PersonalCredentialDeviceParams {
  db: LobeChatDatabase;
  deviceId: string;
  /**
   * The `workspace:<id>` gateway pool this run addresses, when it is not the
   * personal pool — the same value the device dispatcher itself uses
   * (`resolveRunWorkspaceId`). Absent for a personal-scope run, including one
   * routed to a workspace machine (T-240).
   */
  deviceWorkspaceId?: string;
  userId: string;
}

/**
 * Whether a PERSONAL SCM credential (a GitHub Personal access token or a TFS
 * account) may be delivered to this device.
 *
 * The one decision point behind both credential paths:
 * `/scm/github/deviceCredential` (the token a device command may carry) and
 * `/tfs/deviceCheckout` (the credential helper a device checkout may expose).
 * Two copies of this rule used to live at those two call sites; they are
 * deliberately gone, so a change here reaches both — and no caller keeps a
 * fallback of its own.
 *
 * The rule:
 *
 * 1. **The caller's own personal row** — their own machine. Allowed, exactly as
 *    before; `findPersonalByDeviceId` never resolves to a workspace enrollment
 *    of the same machine, so "personal device" keeps its precise meaning.
 * 2. **A workspace-shared machine** — one in the workspace's shared pool
 *    (`visibility = 'public'`), whoever put it there: the admin console, a
 *    member sharing their own machine, or a direct `lh connect --workspace`.
 *    Everyone the row is shared with may run on it, so everyone may bring their
 *    own repository credential to it. What keeps that safe is isolation, not
 *    the share origin: T-345 makes every run on a shared machine work in its
 *    own worktree, so a personal credential never lands in a checkout another
 *    member can read. The verdict is `requiresIsolatedWorktree`, the very
 *    predicate the isolation guard enforces (`assertSharedDeviceIsolation`):
 *    one rule decides both "this run must isolate" and "this machine may carry
 *    your credential", so the two cannot drift.
 * 3. **A private workspace row** (`visibility = 'private'`) — only the member
 *    who enrolled it can address it, so it is the same trust as their own
 *    machine... except it is refused here on purpose: a private row carries no
 *    forced worktree, and an agent could still be pointed at it by another
 *    member's run. Refused too: an enrollment the caller cannot address.
 *
 * Device resolution follows the same scoping as the device gateway: inside a
 * workspace, the row of THAT workspace (`findWorkspaceDeviceById`, which
 * excludes another member's private enrollment); in a personal context,
 * `findResolvableByDeviceId`, which also finds a workspace-shared machine a
 * personal run was routed through. Reading the row through the addressed
 * scope — rather than the first row for the deviceId — keeps an admin share in
 * one workspace from vouching for the same machine in another.
 *
 * Throws only when the lookup itself fails; callers keep their own failure
 * contract (GitHub treats it as "no token", TFS as a refused checkout).
 */
export const canCarryPersonalCredential = async (
  params: PersonalCredentialDeviceParams,
): Promise<boolean> => {
  const devices = new DeviceModel(params.db, params.userId, params.deviceWorkspaceId);

  // 1. The caller's own machine — the personal row, unchanged by this task.
  if (await devices.findPersonalByDeviceId(params.deviceId)) return true;

  // 2. A workspace machine: trusted when it is in the workspace's shared pool,
  //    the same fact that forces an isolated worktree there.
  const device = params.deviceWorkspaceId
    ? await devices.findWorkspaceDeviceById(params.deviceId)
    : await devices.findResolvableByDeviceId(params.deviceId);

  // 3. Everything else — a private enrollment, an inaccessible one — refused.
  return !!device && requiresIsolatedWorktree(device);
};
