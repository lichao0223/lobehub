import type { WorkingDirConfig } from './workingDir';

/**
 * The device fields that decide whether a machine is shared with a whole
 * workspace BY AN ADMINISTRATOR — the one signal that means "many members run
 * on this machine, so none of them may work in the shared checkout".
 *
 * `shareOrigin` is the server-side truth (`devices.share_origin = 'admin'`,
 * written when the admin console shares a machine into a workspace).
 * `sharedByAdmin` is the workspace device list's projection of the same column
 * (`DeviceListItem`), which is the only shape the composer has. Accepting both
 * keeps the composer and the server on one verdict instead of two rules that
 * can drift.
 *
 * A machine a member shared from their personal list (`shareOrigin: 'user'`)
 * is NOT included: that member is the one person using it, and the per-user
 * worktree preference decides for them.
 */
export interface IsolatedWorktreeDevice {
  sharedByAdmin?: boolean | null;
  shareOrigin?: string | null;
}

/**
 * Whether conversations on this device must each get their own worktree.
 *
 * Only `share_origin === 'admin'` counts. A device's `workspaceId` does not:
 * a personal-scope run can resolve a workspace-shared machine (T-240), and a
 * member's own machine may be enrolled in a workspace too.
 */
export const requiresIsolatedWorktree = (
  device: IsolatedWorktreeDevice | null | undefined,
): boolean => device?.shareOrigin === 'admin' || device?.sharedByAdmin === true;

/**
 * Whether a working directory is an isolated checkout rather than the source
 * repository: a linked worktree the app (or the user) selected. Only such a
 * checkout may back a run on a machine {@link requiresIsolatedWorktree}
 * covers.
 */
export const isIsolatedWorktreeCheckout = (config: WorkingDirConfig | null | undefined): boolean =>
  !!config?.git?.isWorktree && !!config.git.activeWorktree;
