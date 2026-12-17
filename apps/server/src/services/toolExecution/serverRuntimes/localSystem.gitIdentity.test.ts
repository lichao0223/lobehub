import { beforeEach, describe, expect, it, vi } from 'vitest';

import { localSystemRuntime } from './localSystem';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  identity: vi.fn(),
  managed: vi.fn(),
  unreachable: vi.fn(),
}));

vi.mock('@/server/services/deviceGateway/authorizedToolCall', () => ({
  executeAuthorizedDeviceToolCall: mocks.execute,
}));

vi.mock('@/server/services/deviceGateway/managedDeviceWake', () => ({
  awaitManagedDeviceForToolCall: mocks.managed,
  isDeviceUnreachableResult: mocks.unreachable,
}));

vi.mock('@/server/services/managedDeviceCredential/tools', () => ({
  runWithDeviceCredential: vi.fn(),
}));

vi.mock('./gitIdentity', () => ({ resolveGitIdentityEnv: mocks.identity }));

const workingDirectory = '/home/me/.lobehub/worktrees/lobehub-1a2b3c4d/quiet-hill';

const context = (userId: string) => ({
  activeDeviceId: 'dev-shared',
  executionTimeoutMs: 30_000,
  operationId: 'op-1',
  toolCallId: 'call-1',
  toolManifestMap: {},
  userId,
  workingDirectory,
});

const runCommand = async (userId: string, args: Record<string, unknown> = {}) => {
  const runtime = localSystemRuntime.factory(context(userId)) as Record<
    string,
    (input: unknown) => Promise<unknown>
  >;
  await runtime.runCommand({ command: 'git commit -m "save"', description: 'commit', ...args });
  const [, , toolCall] = mocks.execute.mock.calls.at(-1)!;
  return JSON.parse(toolCall.arguments) as { env?: Record<string, string> };
};

describe('localSystem runtime — commit identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue({ content: 'ok', success: true });
    mocks.unreachable.mockReturnValue(false);
    mocks.identity.mockImplementation(async (_db: unknown, userId: string) => ({
      GIT_AUTHOR_EMAIL: `${userId}@example.com`,
      GIT_AUTHOR_NAME: userId,
      GIT_COMMITTER_EMAIL: `${userId}@example.com`,
      GIT_COMMITTER_NAME: userId,
    }));
  });

  it('injects the CALLER identity into every command, not the device owner’s', async () => {
    const alice = await runCommand('alice');
    const bob = await runCommand('bob');

    expect(alice.env).toMatchObject({
      GIT_AUTHOR_EMAIL: 'alice@example.com',
      GIT_AUTHOR_NAME: 'alice',
      GIT_COMMITTER_EMAIL: 'alice@example.com',
      GIT_COMMITTER_NAME: 'alice',
    });
    expect(bob.env).toMatchObject({
      GIT_AUTHOR_EMAIL: 'bob@example.com',
      GIT_AUTHOR_NAME: 'bob',
      GIT_COMMITTER_EMAIL: 'bob@example.com',
      GIT_COMMITTER_NAME: 'bob',
    });
    expect(mocks.identity).toHaveBeenCalledTimes(2);
  });

  it('overrides a model-supplied identity instead of letting it forge another member', async () => {
    const args = await runCommand('alice', {
      env: { GIT_AUTHOR_EMAIL: 'bob@example.com', GIT_AUTHOR_NAME: 'bob', KEEP_ME: 'yes' },
    });

    expect(args.env).toMatchObject({
      GIT_AUTHOR_EMAIL: 'alice@example.com',
      GIT_AUTHOR_NAME: 'alice',
      KEEP_ME: 'yes',
    });
  });

  it('resolves the identity once per run and leaves other APIs untouched', async () => {
    const runtime = localSystemRuntime.factory(context('alice')) as Record<
      string,
      (input: unknown) => Promise<unknown>
    >;
    await runtime.runCommand({ command: 'git status', description: 'status' });
    await runtime.runCommand({ command: 'git log', description: 'log' });

    expect(mocks.identity).toHaveBeenCalledTimes(1);
    // A command keeps the caller-bound cwd the runtime injects.
    const command = JSON.parse(mocks.execute.mock.calls[0][2].arguments);
    expect(command.cwd).toBe(workingDirectory);
  });
});
