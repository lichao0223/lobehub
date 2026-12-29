import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  assertSharedDeviceIsolation,
  isGitWorkspaceDirectory,
  SHARED_DEVICE_WORKTREE_REQUIRED,
} from './deviceIsolation';

const mocks = vi.hoisted(() => ({ findResolvableByDeviceId: vi.fn() }));

vi.mock('@/database/models/device', () => ({
  DeviceModel: class {
    findResolvableByDeviceId = mocks.findResolvableByDeviceId;
  },
}));

const deps = { db: {} as LobeChatDatabase, userId: 'user-1' };
const sharedDevice = {
  shareOrigin: 'admin' as const,
  visibility: 'public' as const,
  workspaceId: 'ws-1',
};

describe('isGitWorkspaceDirectory', () => {
  it('recognises a git block or a connected repository', () => {
    expect(isGitWorkspaceDirectory({ git: { isWorktree: false }, path: '/repo' })).toBe(true);
    expect(isGitWorkspaceDirectory({ path: '/repo', repoType: 'github' })).toBe(true);
  });

  it('does not treat a plain chat directory as a git workspace', () => {
    expect(isGitWorkspaceDirectory({ path: '/srv/notes' })).toBe(false);
    expect(isGitWorkspaceDirectory(undefined)).toBe(false);
  });
});

describe('assertSharedDeviceIsolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a git run in the shared checkout of an admin-shared device', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        workingDirectoryConfig: { git: { branch: 'main', isWorktree: false }, path: '/repo' },
      }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: SHARED_DEVICE_WORKTREE_REQUIRED,
    });
    expect(mocks.findResolvableByDeviceId).toHaveBeenCalledWith('dev-shared');
  });

  it('refuses a connected repository even before the git probe fills `git` in', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        workingDirectoryConfig: { path: '/repo', repoType: 'github' },
      }),
    ).rejects.toMatchObject({ message: SHARED_DEVICE_WORKTREE_REQUIRED });
  });

  it('lets the run through once it is in its own worktree, without reading the device', async () => {
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        workingDirectoryConfig: {
          git: {
            activeWorktree: '/home/me/.lobehub/worktrees/repo-1/quiet-hill',
            isWorktree: true,
          },
          path: '/repo',
        },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
  });

  it('lets a worktree picked by hand through, which records no isWorktree flag', async () => {
    // Switching an existing conversation into a worktree from the branch menu
    // writes `activeWorktree` without `isWorktree`; without this the topic would
    // stay refused on the shared machine after the switch.
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        workingDirectoryConfig: {
          git: { activeWorktree: '/home/me/.lobehub/worktrees/repo-1/fix', branch: 'lobehub/fix' },
          path: '/repo',
        },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
  });

  it('leaves a personal or private-enrollment device on the member preference', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({ shareOrigin: null, workspaceId: null });
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-personal',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();

    mocks.findResolvableByDeviceId.mockResolvedValue({
      shareOrigin: 'user',
      visibility: 'private',
      workspaceId: 'ws-1',
    });
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-member-private',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses a git run on a machine a member shared into the workspace pool', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-member-shared',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).rejects.toMatchObject({ message: SHARED_DEVICE_WORKTREE_REQUIRED });
  });

  it('does not force a worktree on a plain directory, or when no device is bound', async () => {
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        workingDirectoryConfig: { path: '/srv/notes' },
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: undefined,
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
  });
});
