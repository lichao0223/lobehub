import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  assertSharedDeviceIsolation,
  isGitWorkspaceDirectory,
  SHARED_DEVICE_WORKTREE_REQUIRED,
} from './deviceIsolation';

const mocks = vi.hoisted(() => ({
  createFirstSendWorktree: vi.fn(),
  findResolvableByDeviceId: vi.fn(),
  listGitBranches: vi.fn(),
  updateMetadata: vi.fn(),
}));

vi.mock('@/database/models/device', () => ({
  DeviceModel: class {
    findResolvableByDeviceId = mocks.findResolvableByDeviceId;
  },
}));

vi.mock('@/server/services/deviceGateway', () => ({
  deviceGateway: { listGitBranches: mocks.listGitBranches },
}));

vi.mock('@/server/services/aiAgent/pipeline/createFirstSendWorktree', () => ({
  createFirstSendWorktree: mocks.createFirstSendWorktree,
}));

const deps = {
  db: {} as LobeChatDatabase,
  topicModel: { updateMetadata: mocks.updateMetadata },
  userId: 'user-1',
};
const sharedDevice = {
  shareOrigin: 'admin' as const,
  visibility: 'public' as const,
  workspaceId: 'ws-1',
};
const worktree = {
  git: {
    activeWorktree: '/home/me/.lobehub/worktrees/repo-1/quiet-hill',
    autoCreated: true,
    branch: 'lobehub/quiet-hill',
    isWorktree: true,
  },
  path: '/repo',
  repoType: 'git' as const,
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
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listGitBranches.mockResolvedValue([{ name: 'main' }]);
    mocks.createFirstSendWorktree.mockResolvedValue(worktree);
    mocks.updateMetadata.mockResolvedValue(undefined);
  });

  it('gives a shared-checkout topic its own worktree and records it on the topic', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-1',
        workingDirectoryConfig: { git: { branch: 'main', isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();

    expect(mocks.findResolvableByDeviceId).toHaveBeenCalledWith('dev-shared');
    expect(mocks.listGitBranches).toHaveBeenCalledWith({
      deviceId: 'dev-shared',
      path: '/repo',
      userId: 'user-1',
      workspaceId: 'ws-1',
    });
    expect(mocks.createFirstSendWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'dev-shared',
        path: '/repo',
        repoType: 'git',
        sourcePath: '/repo',
      }),
      { userId: 'user-1', workspaceId: 'ws-1' },
    );
    expect(mocks.updateMetadata).toHaveBeenCalledWith('tpc-1', {
      workingDirectory: worktree.git.activeWorktree,
      workingDirectoryConfig: worktree,
    });
  });

  it('moves a project-directory topic that reached the run without a git stamp', async () => {
    // A conversation built on a project directory carries only `{ path }` until
    // a shell command happens to stamp a branch — the stamp used to flip the
    // guard from "let it run in the shared checkout" to "refuse forever".
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-project',
        workingDirectoryConfig: { path: '/root/gongy' },
      }),
    ).resolves.toBeUndefined();

    expect(mocks.listGitBranches).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'dev-shared', path: '/root/gongy' }),
    );
    expect(mocks.createFirstSendWorktree).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/root/gongy', sourcePath: '/root/gongy' }),
      expect.anything(),
    );
    expect(mocks.updateMetadata).toHaveBeenCalledWith('tpc-project', {
      workingDirectory: worktree.git.activeWorktree,
      workingDirectoryConfig: worktree,
    });
  });

  it('leaves a plain folder on a shared device alone', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);
    mocks.listGitBranches.mockResolvedValue([]);

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-1',
        workingDirectoryConfig: { path: '/srv/notes' },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.createFirstSendWorktree).not.toHaveBeenCalled();
    expect(mocks.updateMetadata).not.toHaveBeenCalled();
  });

  it('fails closed when the worktree cannot be created', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue(sharedDevice);
    mocks.createFirstSendWorktree.mockRejectedValue(new Error('git worktree add failed'));
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-1',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: SHARED_DEVICE_WORKTREE_REQUIRED,
    });
    expect(mocks.updateMetadata).not.toHaveBeenCalled();
    silence.mockRestore();
  });

  it('lets the run through once it is in its own worktree, without reading the device', async () => {
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-1',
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
    expect(mocks.listGitBranches).not.toHaveBeenCalled();
  });

  it('lets a worktree picked by hand through, which records no isWorktree flag', async () => {
    // Switching an existing conversation into a worktree from the branch menu
    // writes `activeWorktree` without `isWorktree`; without this the topic would
    // get a second worktree after the switch.
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-shared',
        topicId: 'tpc-1',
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
        topicId: 'tpc-1',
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
        topicId: 'tpc-1',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.listGitBranches).not.toHaveBeenCalled();
  });

  it('gives a git run on a machine a member shared into the workspace pool its own worktree', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: 'dev-member-shared',
        topicId: 'tpc-1',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.createFirstSendWorktree).toHaveBeenCalled();
  });

  it('does not touch a run with no device bound', async () => {
    await expect(
      assertSharedDeviceIsolation(deps, {
        deviceId: undefined,
        topicId: 'tpc-1',
        workingDirectoryConfig: { git: { isWorktree: false }, path: '/repo' },
      }),
    ).resolves.toBeUndefined();
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
    expect(mocks.listGitBranches).not.toHaveBeenCalled();
  });
});
