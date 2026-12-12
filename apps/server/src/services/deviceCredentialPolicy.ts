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
 * 2. **A workspace machine** — only one an ADMINISTRATOR shared into the
 *    workspace. That machine is the workspace's trusted development machine,
 *    and T-345 makes every run on it work in its own worktree, so a personal
 *    credential never lands in a checkout another member can read. The verdict
 *    is `requiresIsolatedWorktree`, the very predicate the isolation guard
 *    enforces (`assertSharedDeviceIsolation`): one rule decides both "this run
 *    must isolate" and "this machine may carry your credential", so the two
 *    cannot drift.
 * 3. **A machine a member shared** (`share_origin = 'user'`) — refused. The
 *    worktree rule does not cover it (the sharer keeps their own preference),
 *    so nothing guarantees a personal credential would stay out of a shared
 *    checkout. Also refused: an enrollment the caller cannot address, and the
 *    caller's own non-personal workspace row that was not shared by an admin.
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

  // 2. A workspace machine: trusted only when an administrator shared it, the
  //    same `share_origin === 'admin'` fact (and `sharedByAdmin` projection)
  //    that forces an isolated worktree.
  const device = params.deviceWorkspaceId
    ? await devices.findWorkspaceDeviceById(params.deviceId)
    : await devices.findResolvableByDeviceId(params.deviceId);

  // 3. Everything else — a member share, an inaccessible enrollment, an
  //    unshared workspace row — stays refused.
  return !!device && requiresIsolatedWorktree(device);
};
