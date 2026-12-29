import type { WorkingDirConfig } from './workingDir';

/**
 * The device fields that decide whether a machine is SHARED with a workspace —
 * the one signal that means "several members run on this machine, so none of
 * them may work in the shared checkout".
 *
 * `visibility === 'public'` is the server-side truth: the enrollment is in the
 * workspace's shared pool, so any member (and any run they send) may land on
 * that machine. That covers every way a machine gets there — the admin console
 * (`share_origin = 'admin'`), a member sharing their own machine, and a direct
 * `lh connect --workspace` enrollment published afterwards.
 *
 * `sharedByAdmin` is the workspace device list's projection of the admin case
 * (`DeviceListItem`), which is the only shape the composer has. `shareOrigin`
 * is the raw column. Both are kept alongside `visibility` so a projection that
 * predates one of the fields still reads as shared — landing on the stricter
 * side, never the looser one.
 *
 * A `private` workspace row is NOT shared: only the member who enrolled it can
 * address it, so it is that member's own machine and their per-user worktree
 * preference decides.
 */
export interface IsolatedWorktreeDevice {
  sharedByAdmin?: boolean | null;
  shareOrigin?: string | null;
  visibility?: string | null;
}

/**
 * Whether conversations on this device must each get their own worktree.
 *
 * Only a workspace-shared machine counts. A device's `workspaceId` does not:
 * a personal-scope run can resolve a workspace-shared machine (T-240), and a
 * member's own machine may be enrolled in a workspace too.
 */
export const requiresIsolatedWorktree = (
  device: IsolatedWorktreeDevice | null | undefined,
): boolean =>
  device?.visibility === 'public' ||
  device?.shareOrigin === 'admin' ||
  device?.sharedByAdmin === true;

/**
 * Whether a working directory is an isolated checkout rather than the source
 * repository: a linked worktree the app (or the user) selected. Only such a
 * checkout may back a run on a machine {@link requiresIsolatedWorktree}
 * covers.
 *
 * `isWorktree` is only stamped by the newer writers (the first-send worktree,
 * the shell side-effect hooks). A worktree picked by hand from the branch menu
 * records just `activeWorktree`, so a distinct `activeWorktree` is evidence
 * enough — the same fallback the client's `isWorktreeCheckout` applies.
 */
export const isIsolatedWorktreeCheckout = (config: WorkingDirConfig | null | undefined): boolean => {
  const git = config?.git;
  if (!git?.activeWorktree) return false;
  return git.isWorktree === true || git.activeWorktree !== config?.path;
};
