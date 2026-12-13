import type { LobeChatDatabase } from '@lobechat/database';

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
 * 2. **A workspace machine the caller can address** — shared with the whole
 *    workspace (`visibility = 'public'`, whoever put it there: the admin
 *    console, a member sharing their own machine, a direct
 *    `lh connect --workspace`) or private to the member who enrolled it.
 *    Addressable is the whole test: `findWorkspaceDeviceById` /
 *    `findResolvableByDeviceId` already scope a private row to its enroller,
 *    so a private row only ever resolves for the person who put the machine
 *    there — their own machine in every way that matters.
 * 3. **An enrollment the caller cannot address** — refused.
 *
 * Isolation is NOT this function's business. Credentials travel per command as
 * environment variables (`GITHUB_TOKEN` + a `credential.helper` that echoes it)
 * and are never written to a git config or a checkout, so they cannot outlive
 * the command on a machine someone else later uses. What forces a worktree on
 * a shared machine is `assertSharedDeviceIsolation` for a different reason:
 * two members cannot edit one checkout's files at the same time.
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

  // 2. A workspace machine the caller can address: the row lookup IS the
  //    permission check — a private enrollment of another member does not
  //    resolve here at all.
  const device = params.deviceWorkspaceId
    ? await devices.findWorkspaceDeviceById(params.deviceId)
    : await devices.findResolvableByDeviceId(params.deviceId);

  // 3. Nothing resolvable — the caller cannot address this machine.
  return !!device;
};
