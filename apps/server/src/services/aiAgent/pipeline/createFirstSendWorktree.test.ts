import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFirstSendWorktree } from './createFirstSendWorktree';

const mocks = vi.hoisted(() => ({
  addGitWorktree: vi.fn(),
  gitAheadBehind: vi.fn(),
  systemInfo: vi.fn(),
}));

vi.mock('@/server/services/deviceGateway', () => ({
  deviceGateway: {
    addGitWorktree: mocks.addGitWorktree,
    gitAheadBehind: mocks.gitAheadBehind,
    queryDeviceSystemInfo: mocks.systemInfo,
  },
}));

const principal = { userId: 'user-1' };

const worktree = (branch: string) => ({
  baseBranch: 'main',
  branch,
  deviceId: 'dev-shared',
  path: '/repo',
  repoType: 'git' as const,
  sourcePath: '/repo',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.systemInfo.mockResolvedValue({ homePath: '/home/me' });
  mocks.gitAheadBehind.mockImplementation(async ({ branch }: { branch: string }) => ({
    ahead: 0,
    behind: 0,
    branch,
    hasUpstream: true,
  }));
  mocks.addGitWorktree.mockImplementation(async (params: any) => ({
    startPoint: params.startPoint,
    success: true,
    worktreePath: params.worktreePath,
  }));
});

describe('createFirstSendWorktree — one conversation, one checkout', () => {
  it('derives a distinct path per topic branch under the central worktree root', async () => {
    const first = await createFirstSendWorktree(
      worktree('lobehub/202601010000-quiet-hill'),
      principal,
    );
    const second = await createFirstSendWorktree(
      worktree('lobehub/202601010001-brave-otter'),
      principal,
    );

    expect(first.git?.branch).toBe('lobehub/202601010000-quiet-hill');
    expect(second.git?.branch).toBe('lobehub/202601010001-brave-otter');
    expect(first.git?.activeWorktree).toMatch(
      /^\/home\/me\/\.lobehub\/worktrees\/repo-[\da-f]{8}\/202601010000-quiet-hill$/,
    );
    expect(second.git?.activeWorktree).toMatch(
      /^\/home\/me\/\.lobehub\/worktrees\/repo-[\da-f]{8}\/202601010001-brave-otter$/,
    );
    expect(first.git?.activeWorktree).not.toBe(second.git?.activeWorktree);
    // Each checkout is on its own branch, never a second checkout of one branch.
    expect(first.sessionPath).toBe(first.git?.activeWorktree);
    expect(second.sessionPath).toBe(second.git?.activeWorktree);
  });

  it('rejects the run when the device cannot create the worktree', async () => {
    mocks.addGitWorktree.mockResolvedValue({
      error: 'fatal: not a git repository',
      success: false,
    });

    await expect(
      createFirstSendWorktree(worktree('lobehub/202601010002-slow-river'), principal),
    ).rejects.toThrow('fatal: not a git repository');
  });

  it('rejects a device that silently forks the worktree from HEAD', async () => {
    mocks.addGitWorktree.mockImplementation(async (params: any) => ({
      startPoint: 'HEAD',
      success: true,
      worktreePath: params.worktreePath,
    }));

    await expect(
      createFirstSendWorktree(worktree('lobehub/202601010003-late-cloud'), principal),
    ).rejects.toThrow('The device did not create the requested worktree.');
  });
});
