import { generateWorktreeBranchName } from '@lobechat/const';
import type { LobeChatDatabase } from '@lobechat/database';
import type { WorkingDirConfig } from '@lobechat/types';
import {
  getWorkingDirEffectivePath,
  getWorkingDirSourcePath,
  isIsolatedWorktreeCheckout,
  requiresIsolatedWorktree,
} from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { DeviceModel } from '@/database/models/device';
import type { TopicModel } from '@/database/models/topic';
import { createFirstSendWorktree } from '@/server/services/aiAgent/pipeline/createFirstSendWorktree';
import { deviceGateway } from '@/server/services/deviceGateway';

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
 * Why a run could not be isolated on a shared machine, in words the person who
 * sent it can act on. Kept as a constant so the rejection path, its tests and
 * the UI copy stay identical.
 */
export const SHARED_DEVICE_WORKTREE_REQUIRED =
  'This machine is shared with your workspace, so a conversation may not run in its shared checkout. ' +
  'Send again from the repository directory with "New worktree" enabled — LobeHub creates a separate worktree for this conversation.';

export interface DeviceIsolationDeps {
  db: LobeChatDatabase;
  /** The topic the run belongs to; a worktree this guard creates is recorded there. */
  topicModel: Pick<TopicModel, 'updateMetadata'>;
  userId: string;
  workspaceId?: string;
}

/**
 * Keep a run on a machine shared with the workspace out of the shared checkout.
 *
 * On such a machine several members use the same physical checkout, so every
 * conversation must work in its own linked worktree. The composer forces one
 * for a draft send, but a topic can be created without it — a project-directory
 * conversation built straight on the directory (no composer git target at all),
 * an older client, a direct API call. Instead of waiting for a client that may
 * never ask, the server gives that topic its worktree here and records it on the
 * topic, so the run continues in the checkout it may use. An existing topic that
 * landed in the shared checkout is moved the same way on its next turn.
 *
 * A plain folder (no git branches on the device) has no shared checkout to
 * protect and is left alone, as is a run already in its own worktree. Only when
 * the worktree cannot be created (device offline, git refuses) does the run
 * fail closed with a readable reason: falling back to the shared directory
 * would defeat the isolation.
 *
 * Device resolution is `findResolvableByDeviceId`, the same rule the gateway
 * uses, so a personal-scope run routed to a workspace-shared machine (T-240)
 * is covered too. The verdict itself is `requiresIsolatedWorktree`, which reads
 * the row's shared-pool membership (`visibility === 'public'`).
 */
export const assertSharedDeviceIsolation = async (
  deps: DeviceIsolationDeps,
  params: {
    deviceId?: string | null;
    topicId?: string;
    workingDirectoryConfig?: WorkingDirConfig | null;
  },
): Promise<void> => {
  const { deviceId, topicId, workingDirectoryConfig } = params;
  if (!deviceId) return;
  if (isIsolatedWorktreeCheckout(workingDirectoryConfig)) return;

  const sourcePath = getWorkingDirSourcePath(workingDirectoryConfig);
  if (!sourcePath) return;

  const device = await new DeviceModel(
    deps.db,
    deps.userId,
    deps.workspaceId,
  ).findResolvableByDeviceId(deviceId);
  if (!device || !requiresIsolatedWorktree(device)) return;

  // The device, not the topic's own metadata, says whether this path is a git
  // checkout: a project-directory topic carries only `{ path }` until a shell
  // command happens to stamp a branch, which is exactly how one slipped into
  // the shared checkout before. An unreachable device answers nothing — the
  // device dispatch reports that on its own.
  const principal = { userId: deps.userId, workspaceId: device.workspaceId ?? undefined };
  const branches = await deviceGateway.listGitBranches({
    ...principal,
    deviceId,
    path: sourcePath,
  });
  if (!branches?.length) return;

  if (!topicId) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: SHARED_DEVICE_WORKTREE_REQUIRED });
  }

  let next: WorkingDirConfig;
  try {
    next = await createFirstSendWorktree(
      {
        branch: generateWorktreeBranchName({
          exclude: branches.map(({ name }) => name),
          now: new Date(),
        }),
        deviceId,
        path: sourcePath,
        repoType: workingDirectoryConfig?.repoType ?? 'git',
        sourcePath,
      },
      principal,
    );
  } catch (error) {
    console.error('[deviceIsolation] could not create a worktree for a shared-device run', error);
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: SHARED_DEVICE_WORKTREE_REQUIRED });
  }

  await deps.topicModel.updateMetadata(topicId, {
    workingDirectory: getWorkingDirEffectivePath(next),
    workingDirectoryConfig: next,
  });
};
