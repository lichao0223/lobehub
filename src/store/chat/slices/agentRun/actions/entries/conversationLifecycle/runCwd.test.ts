import type { ConversationContext, WorkingDirConfig } from '@lobechat/types';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDeviceStore } from '@/store/device';
import type { ProjectDirectory } from '@/store/projectWorkingDirectory';
import { useProjectDirectoryStore } from '@/store/projectWorkingDirectory';

import { resolveSendProjectRun, resolveSendRunCwd } from './runCwd';

vi.mock('@lobechat/const', async (importOriginal) => ({
  ...(await importOriginal()),
  isDesktop: true,
}));

const worktree: WorkingDirConfig = {
  git: {
    activeWorktree: '/Users/me/.lobehub/worktrees/lobehub-0000beef/quiet-hill',
    autoCreated: true,
    autoCreatedAt: '2026-11-17T00:00:00.000Z',
    branch: 'lobehub/quiet-hill',
  },
  path: '/code/lobehub',
  repoType: 'github',
  sessionPath: '/Users/me/.lobehub/worktrees/lobehub-0000beef/quiet-hill',
};

const base = {
  agencyConfig: {
    boundDeviceId: 'dev-1',
    executionTarget: 'device' as const,
    workingDirByDevice: { 'dev-1': { path: '/code/lobehub' } },
  },
  chatConfig: undefined,
  currentDeviceId: 'dev-local',
  existingTopic: undefined,
  heterogeneousProvider: undefined,
  inheritedTopic: undefined,
  isGatewayMode: true,
  legacyAgentWorkingDirectory: undefined,
  stagedDirectoryPath: undefined,
  workspaceScoped: false,
};

const existingTopic = {
  metadata: { boundDeviceId: 'dev-1', workingDirectoryConfig: worktree },
};

describe('resolveSendRunCwd with a pinned worktree', () => {
  it('starts a Desktop API-bound session in its newly created checkout', async () => {
    const result = await resolveSendRunCwd({
      ...base,
      agencyConfig: { executionTarget: 'local' },
      draftWorkingDirectory: worktree,
      heterogeneousProvider: { authMode: 'api', type: 'claude-code' },
      inheritedTopic: { metadata: { workingDirectoryConfig: { path: '/code/old' } } },
      stagedDirectoryPath: worktree.path,
    });

    expect(result.workingDirectoryConfig).toEqual(worktree);
    expect(result.workingDirectory).toBe(worktree.sessionPath);
  });

  it('keeps a device-bound topic in its saved worktree', async () => {
    const result = await resolveSendRunCwd({ ...base, existingTopic });

    expect(result.runCwdDeviceId).toBe('dev-1');
    expect(result.workingDirectoryConfig).toEqual(worktree);
    expect(result.workingDirectory).toBe(worktree.git!.activeWorktree);
  });

  it('continues a local CLI agent’s session in the same worktree', async () => {
    const result = await resolveSendRunCwd({
      ...base,
      existingTopic,
      heterogeneousProvider: { type: 'claude-code' },
    });

    expect(result.workingDirectory).toBe(worktree.git!.activeWorktree);
  });

  it('keeps an existing topic’s worktree instead of taking a staged project directory', async () => {
    const result = await resolveSendRunCwd({
      ...base,
      existingTopic,
      stagedDirectoryPath: '/code/lobehub',
    });

    expect(result.workingDirectoryConfig).toEqual(worktree);
  });

  it('never moves an existing topic', async () => {
    const existingTopic = {
      metadata: { boundDeviceId: 'dev-1', workingDirectoryConfig: { path: '/code/other' } },
    };
    const result = await resolveSendRunCwd({
      ...base,
      existingTopic,
    });

    expect(result.workingDirectoryConfig).toEqual({ path: '/code/other' });
    expect(result.workingDirectory).toBe('/code/other');
  });

  it('keeps the agent default for topics without a pinned directory', async () => {
    const result = await resolveSendRunCwd(base);
    expect(result.workingDirectoryConfig).toEqual({ path: '/code/lobehub' });
  });
});

describe('resolveSendProjectRun — a staged draft across a direct @mention', () => {
  const directory = (id: string, deviceId: string) =>
    ({ deviceId, id, projectId: 'prj', runnable: true }) as unknown as ProjectDirectory;

  afterEach(() => {
    useProjectDirectoryStore.setState({ directoriesMap: {} });
    useDeviceStore.setState({ deviceListMap: {} } as never);
  });

  // The first message of a project draft @mentions another agent (supervisor
  // dispatch): the mention only routes this run. Dropping the draft's project
  // binding here created the topic outside the project, so the project topic
  // list never had it and the route read "this topic does not belong to this
  // project" after the revalidate loop gave up.
  it('keeps the staged directory binding when the first send @mentions an agent', async () => {
    useProjectDirectoryStore.setState({
      directoriesMap: { prj: [directory('dir-1', 'dev-1')] },
    } as never);

    const result = await resolveSendProjectRun({
      agencyConfig: { boundDeviceId: 'dev-1', executionTarget: 'device' },
      boundTopic: undefined,
      context: { agentId: 'agt-owner' } as ConversationContext,
      directMentionRoute: true,
      isGatewayMode: true,
      ownerAgentId: 'agt-owner',
      pendingDirectory: { agentId: 'agt-owner', projectWorkingDirectoryId: 'dir-1' },
      sourceTopic: undefined,
    });

    expect(result?.newTopicProject).toEqual({
      projectId: 'prj',
      projectWorkingDirectoryId: 'dir-1',
    });
    expect(result?.stagedDirectory?.id).toBe('dir-1');
  });

  // The intentional asymmetry: a handoff source's directory is still not
  // inherited into a mention-routed send — only the staged draft binding is.
  it('still drops the handoff source inheritance on a direct mention', async () => {
    const result = await resolveSendProjectRun({
      agencyConfig: undefined,
      boundTopic: undefined,
      context: { agentId: 'agt-owner' } as ConversationContext,
      directMentionRoute: true,
      isGatewayMode: true,
      ownerAgentId: 'agt-owner',
      pendingDirectory: undefined,
      sourceTopic: { projectId: 'prj-src', projectWorkingDirectoryId: 'dir-src' },
    });

    expect(result?.newTopicProject).toBeUndefined();
    expect(result?.stagedDirectory).toBeUndefined();
  });
});
