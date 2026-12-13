import type { LobeChatDatabase } from '@lobechat/database';
import type { WorkingDirConfig } from '@lobechat/types';
import { isIsolatedWorktreeCheckout, requiresIsolatedWorktree } from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { DeviceModel } from '@/database/models/device';

export { isIsolatedWorktreeCheckout, requiresIsolatedWorktree };

/**
 * Whether the working directory describes a git workspace at all. A plain
 * chat that merely runs in a folder has no `git` block, so the isolation rule
 * below does not apply to it — there is no shared checkout to protect, and
 * forcing a worktree on a non-repository directory would refuse every run.
 *
 * A structured `repoType` counts too: the picker records it for a connected
 * GitHub repository before the first git probe has filled in `git`.
 */
export const isGitWorkspaceDirectory = (config: WorkingDirConfig | null | undefined): boolean =>
  !!config?.git || !!config?.repoType;

/**
 * Why a run was refused, in words the person who sent it can act on. Kept as a
 * constant so the rejection path, its tests and the UI copy stay identical.
 */
export const SHARED_DEVICE_WORKTREE_REQUIRED =
  'This machine is shared with your workspace, so a conversation may not run in its shared checkout. ' +
  'Send again from the repository directory with "New worktree" enabled — LobeHub creates a separate worktree for this conversation.';

export interface DeviceIsolationDeps {
  db: LobeChatDatabase;
  userId: string;
  workspaceId?: string;
}

/**
 * Fail-closed guard for a device run that resolved a git working directory.
 *
 * On a machine shared with the workspace, several members use the same
 * physical checkout. A run there must work in its own linked worktree; falling
 * back to the shared directory defeats the isolation, so this refuses the run
 * with a readable reason instead of continuing.
 *
 * The device row is read only for the case that can actually be wrong (a git
 * directory that is not an isolated worktree): a personal device, a private
 * workspace enrollment, or a run already in its worktree pays nothing extra.
 *
 * Device resolution is `findResolvableByDeviceId`, the same rule the gateway
 * uses, so a personal-scope run routed to a workspace-shared machine (T-240)
 * is covered too. The verdict itself is `requiresIsolatedWorktree`, which
 * reads the row's shared-pool membership (`visibility === 'public'`).
 */
export const assertSharedDeviceIsolation = async (
  deps: DeviceIsolationDeps,
  params: { deviceId?: string | null; workingDirectoryConfig?: WorkingDirConfig | null },
): Promise<void> => {
  const { deviceId, workingDirectoryConfig } = params;
  if (!deviceId || !isGitWorkspaceDirectory(workingDirectoryConfig)) return;
  if (isIsolatedWorktreeCheckout(workingDirectoryConfig)) return;

  const device = await new DeviceModel(
    deps.db,
    deps.userId,
    deps.workspaceId,
  ).findResolvableByDeviceId(deviceId);
  if (!device || !requiresIsolatedWorktree(device)) return;

  throw new TRPCError({
    code: 'PRECONDITION_FAILED',
    message: SHARED_DEVICE_WORKTREE_REQUIRED,
  });
};
