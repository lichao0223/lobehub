// @vitest-environment node
// Warm the router module before the first test's timeout: the shared bot
// loaders in testUtils import it lazily.
import './index';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentBridgeService } from '@/server/services/bot/AgentBridgeService';

import { getMessengerSystemStrings } from '../systemReply';
import {
  fakeMessage,
  fakeYufengDmThread,
  loadYufengBot,
  mockAgentExistsById,
  mockChatBot,
  mockFindLink,
  mockHandleMention,
  mockListMessengerBindableAgents,
  mockSetActiveAgentById,
  mockYufengBinder,
  resetMessengerRouterMocks,
} from './testUtils';

vi.mock('@/database/core/db-adaptor', async () => (await import('./testUtils')).dbAdaptorModule());
vi.mock('@/server/modules/AgentRuntime/redis', async () =>
  (await import('./testUtils')).agentRuntimeRedisModule(),
);
vi.mock('@/business/server/bot/featureAccess', async () =>
  (await import('./testUtils')).featureAccessModule(),
);
vi.mock('@/envs/gateway', async () => (await import('./testUtils')).gatewayEnvModule());
vi.mock('../installations', async () => (await import('./testUtils')).installationsModule());
vi.mock('../oauth/slackOAuth', async () => (await import('./testUtils')).slackOAuthModule());
vi.mock('@lobechat/business-const', async () =>
  (await import('./testUtils')).businessConstModule(),
);
vi.mock('@/config/messenger', async () => (await import('./testUtils')).messengerConfigModule());
vi.mock('chat', async () => (await import('./testUtils')).chatModule());
vi.mock('@chat-adapter/state-ioredis', async () =>
  (await import('./testUtils')).stateIoredisModule(),
);
vi.mock('@/server/services/bot/AgentBridgeService', async () =>
  (await import('./testUtils')).agentBridgeServiceModule(),
);
vi.mock('@/database/models/agent', async () => (await import('./testUtils')).agentModelModule());
vi.mock('@/database/models/messengerAccountLink', async () =>
  (await import('./testUtils')).messengerAccountLinkModule(),
);
vi.mock('@/database/models/workspace', async () =>
  (await import('./testUtils')).workspaceModelModule(),
);
vi.mock('@/server/services/aiAgent', async () => (await import('./testUtils')).aiAgentModule());
vi.mock('@/database/models/workspaceUserSettings', async () =>
  (await import('./testUtils')).workspaceUserSettingsModule(),
);
vi.mock('@/server/services/resourcePermission', async () =>
  (await import('./testUtils')).resourcePermissionModule(),
);
vi.mock('@/server/services/bot/replyTemplate', async () =>
  (await import('./testUtils')).replyTemplateModule(),
);
vi.mock('../platforms/slack/binder', async () => (await import('./testUtils')).slackBinderModule());
vi.mock('../platforms/telegram/binder', async () =>
  (await import('./testUtils')).telegramBinderModule(),
);
vi.mock('../platforms/wechat/binder', async () =>
  (await import('./testUtils')).wechatBinderModule(),
);
vi.mock('../platforms/linq/binder', async () => (await import('./testUtils')).linqBinderModule());
vi.mock('../platforms/linq/webhook', async () => (await import('./testUtils')).linqWebhookModule());
vi.mock('../platforms/yufeng/binder', async () =>
  (await import('./testUtils')).yufengBinderModule(),
);

const strings = getMessengerSystemStrings('yufeng');
const bridgeStatics = AgentBridgeService as unknown as Record<
  'clearActiveThread' | 'getActiveOperationId' | 'isThreadActive' | 'requestStop',
  ReturnType<typeof vi.fn>
>;

const LINK = {
  activeAgentId: 'agt_a',
  id: 'link_yufeng',
  platformUserId: '20001',
  tenantId: '',
  userId: 'user_alice',
  workspaceId: null,
};

const AGENT_ROWS = [
  { id: 'agt_a', isPrivate: false, title: 'A' },
  { id: 'agt_b', isPrivate: false, title: 'B' },
];

/** Drive the first-touch yufeng DM handler with a text message. */
const sendYufengDm = async (text: string) => {
  await loadYufengBot();
  const handler = mockChatBot.onNewMention.mock.calls.at(-1)![0] as (
    thread: any,
    msg: any,
  ) => Promise<void>;
  const thread = fakeYufengDmThread();
  await handler(
    thread,
    fakeMessage({
      author: { isBot: false, userId: '20001', userName: 'lichao' },
      isMention: true,
      text,
    }),
  );
  return thread;
};

beforeEach(() => {
  resetMessengerRouterMocks();
  mockListMessengerBindableAgents.mockResolvedValue(AGENT_ROWS);
  mockAgentExistsById.mockResolvedValue(true);
  mockFindLink.mockResolvedValue(LINK);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('MessengerRouter yufeng text commands', () => {
  it('lists agents as a numbered text list via sendDmText (/agents)', async () => {
    await sendYufengDm('/agents');

    expect(mockFindLink).toHaveBeenCalledWith(expect.anything(), 'yufeng', '20001', '');
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledTimes(1);
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith(
      'chat-10001',
      'Your agents:\n1. A (active)\n2. B\n\nReply with /agents <n> to switch the active agent.',
    );
    expect(mockHandleMention).not.toHaveBeenCalled();
  });

  it('switches the active agent on /agents <n>', async () => {
    await sendYufengDm('/agents 2');

    expect(mockSetActiveAgentById).toHaveBeenCalledWith(expect.anything(), 'link_yufeng', 'agt_b');
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith(
      'chat-10001',
      strings.activeAgentChanged('B'),
    );
  });

  it('replies with the usage hint for an out-of-range /agents <n>', async () => {
    await sendYufengDm('/agents 99');

    expect(mockSetActiveAgentById).not.toHaveBeenCalled();
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith('chat-10001', strings.agentsUsage(2));
  });

  it('resets the topic on /new', async () => {
    const thread = await sendYufengDm('/new');

    expect(thread.setState).toHaveBeenCalledWith({ topicId: undefined }, { replace: true });
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith('chat-10001', strings.newStarted);
  });

  it('reports an idle /stop against the yufeng thread id', async () => {
    bridgeStatics.isThreadActive.mockReturnValue(false);

    await sendYufengDm('/stop');

    expect(bridgeStatics.isThreadActive).toHaveBeenCalledWith('yufeng:bot-10001:chat-10001');
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith('chat-10001', strings.stopNotActive);
  });

  it('queues a deferred /stop while the run has no operation id yet', async () => {
    bridgeStatics.isThreadActive.mockReturnValue(true);
    bridgeStatics.getActiveOperationId.mockReturnValue(undefined);

    await sendYufengDm('/stop');

    expect(bridgeStatics.requestStop).toHaveBeenCalledWith('yufeng:bot-10001:chat-10001');
    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith('chat-10001', strings.stopRequested);
  });

  it('routes /start from an unbound sender to the binder link flow', async () => {
    mockFindLink.mockResolvedValue(null);

    await sendYufengDm('/start');

    expect(mockYufengBinder.handleUnlinkedMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        authorUserId: '20001',
        authorUserName: 'lichao',
        chatId: 'chat-10001',
      }),
    );
    expect(mockYufengBinder.sendDmText).not.toHaveBeenCalledWith(
      'chat-10001',
      strings.checkDirectMessage,
    );
  });

  it('answers /help with the shared command list', async () => {
    await sendYufengDm('/help');

    expect(mockYufengBinder.sendDmText).toHaveBeenCalledWith('chat-10001', strings.help);
  });
});
