// @vitest-environment node
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { lifecycleRouter } from './lifecycle';

/**
 * CUST-030: `createAgent` is a real switch, not a hidden button.
 *
 * The client stops rendering the "+", but the same account could previously
 * still call the endpoint directly — or ask an agent in a conversation to create
 * one through the Agent Builder tool, which creates through
 * `createAgentOnly`. These cases pin the server side of the promise: with the
 * gate closed, a normal user gets FORBIDDEN and no agent is created.
 *
 * The gate rule itself (administrator bypass, exception list) lives in
 * `isFeatureGateEnabledForUser` and is covered by its own suite; here it is
 * mocked so each case asserts only the wiring.
 */

vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const { authedProcedure } = await import('@/libs/trpc/lambda');
  const { trpc } = await import('@/libs/trpc/lambda/init');
  const passThrough = trpc.middleware(async (opts: any) => opts.next());

  return {
    ...actual,
    lobeWorkspaceAuth: passThrough,
    requireWorkspaceRoleWhenScoped: () => passThrough,
    wsCompatProcedure: authedProcedure,
  };
});

const mocks = vi.hoisted(() => ({
  addAgentToGroup: vi.fn(),
  addPlatformAgent: vi.fn(),
  create: vi.fn(),
  createAgent: vi.fn(),
  createAgentDirectChannel: vi.fn(),
  isFeatureGateEnabledForUser: vi.fn(),
  isSandboxAvailableForUser: vi.fn(),
}));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: vi.fn(() => ({})) }));
vi.mock('@/business/server/trpc-middlewares/rbacPermission', () => ({
  withScopedPermission: vi.fn(() => (opts: any) => opts.next({ ctx: opts.ctx })),
}));
vi.mock('@/database/models/chatGroup', () => ({
  ChatGroupModel: vi.fn(function () {
    return { addAgentToGroup: mocks.addAgentToGroup };
  }),
}));
vi.mock('@/database/models/agent', () => ({
  AgentModel: vi.fn(function () {
    return { create: mocks.create };
  }),
}));
vi.mock('@/database/models/file', () => ({ FileModel: vi.fn() }));
vi.mock('@/database/models/knowledgeBase', () => ({ KnowledgeBaseModel: vi.fn() }));
vi.mock('@/database/models/session', () => ({ SessionModel: vi.fn() }));
vi.mock('@/server/services/editLock', () => ({ EditLockService: vi.fn() }));
vi.mock('@/server/services/agent', () => ({
  AgentService: vi.fn(function () {
    return { addPlatformAgent: mocks.addPlatformAgent, createAgent: mocks.createAgent };
  }),
}));
vi.mock('@/server/services/sandbox', () => ({
  isSandboxAvailableForUser: mocks.isSandboxAvailableForUser,
}));
vi.mock('@/business/server/channel/lifecycle', () => ({
  createAgentDirectChannel: mocks.createAgentDirectChannel,
}));
vi.mock('@/business/server/adminConsole/featureGates', () => ({
  isFeatureGateEnabledForUser: mocks.isFeatureGateEnabledForUser,
}));

const caller = () => lifecycleRouter.createCaller({ userId: 'user_normal' } as never);

const expectForbidden = async (run: () => Promise<unknown>) => {
  const error = await run().catch((cause) => cause);

  expect(error).toBeInstanceOf(TRPCError);
  expect((error as TRPCError).code).toBe('FORBIDDEN');
  expect((error as TRPCError).message).toBe('Creating agents is not enabled for this account');
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createAgent.mockResolvedValue({ agentId: 'agt_new' });
  mocks.create.mockResolvedValue({ id: 'agt_builder' });
  mocks.addPlatformAgent.mockResolvedValue({ agentId: 'agt_platform', created: true });
  mocks.isFeatureGateEnabledForUser.mockResolvedValue(true);
});

describe('agent.createAgent under a closed createAgent gate (CUST-030)', () => {
  it('creates the agent while the gate is open', async () => {
    await expect(caller().createAgent({ config: { title: 'A' } })).resolves.toEqual({
      agentId: 'agt_new',
    });
    expect(mocks.createAgent).toHaveBeenCalledTimes(1);
  });

  it('refuses a direct call when the gate is closed for this account', async () => {
    mocks.isFeatureGateEnabledForUser.mockResolvedValue(false);

    await expectForbidden(() => caller().createAgent({ config: { title: 'A' } }));

    // The refusal must happen before the agent exists, not after.
    expect(mocks.createAgent).not.toHaveBeenCalled();
    expect(mocks.createAgentDirectChannel).not.toHaveBeenCalled();
  });

  it('refuses the conversation Agent Builder path too', async () => {
    // `createAgentOnly` is what the Agent Builder tool calls from a chat, so a
    // closed gate has to stop it as well — otherwise asking an agent to "create
    // an assistant" silently bypasses the switch.
    mocks.isFeatureGateEnabledForUser.mockResolvedValue(false);

    await expectForbidden(() =>
      caller().createAgentOnly({ config: { title: 'B' }, groupId: 'grp_1' }),
    );

    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.addAgentToGroup).not.toHaveBeenCalled();
  });

  it('lets the conversation Agent Builder path create while the gate is open', async () => {
    await expect(
      caller().createAgentOnly({ config: { title: 'B' }, groupId: 'grp_1' }),
    ).resolves.toEqual({ agentId: 'agt_builder' });

    expect(mocks.addAgentToGroup).toHaveBeenCalledWith('grp_1', 'agt_builder');
  });

  it('refuses adding a platform agent when the gate is closed', async () => {
    mocks.isFeatureGateEnabledForUser.mockResolvedValue(false);

    await expectForbidden(() => caller().addPlatformAgent({ id: 'platform-1' }));

    expect(mocks.addPlatformAgent).not.toHaveBeenCalled();
  });

  it('asks the gate about the caller, for the createAgent switch', async () => {
    await caller().createAgent({ config: { title: 'A' } });

    expect(mocks.isFeatureGateEnabledForUser).toHaveBeenCalledWith(
      {},
      'createAgent',
      'user_normal',
    );
  });
});
