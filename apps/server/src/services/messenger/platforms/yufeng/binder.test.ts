// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YufengApi } from '@/server/services/bot/platforms/yufeng/api';
import { YufengWebhookClient } from '@/server/services/bot/platforms/yufeng/client';

import { issueLinkToken } from '../../linkTokenStore';
import { MessengerYufengBinder } from './binder';

vi.mock('@/envs/app', () => ({
  appEnv: { APP_URL: 'https://app.example.com' },
}));

vi.mock('@/config/messenger', () => ({
  getMessengerYufengConfig: vi.fn(),
}));

vi.mock('../../linkTokenStore', () => ({
  issueLinkToken: vi.fn(),
}));

vi.mock('@/server/services/bot/platforms/yufeng/api', () => ({
  YufengApi: vi.fn(),
}));

vi.mock('@/server/services/bot/platforms/yufeng/client', () => ({
  YufengWebhookClient: vi.fn(),
}));

const { getMessengerYufengConfig } = await import('@/config/messenger');

const VALID_CONFIG = { botId: 'bot-10001', botToken: 'yf-bot-token' };

let sendMessage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sendMessage = vi.fn().mockResolvedValue('msg-1');
  vi.mocked(YufengApi).mockImplementation(function () {
    return { sendMessage } as any;
  });
  vi.mocked(getMessengerYufengConfig).mockResolvedValue(VALID_CONFIG as any);
  vi.mocked(issueLinkToken).mockResolvedValue('rand-yf-1');
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('MessengerYufengBinder.createClient', () => {
  it('returns null when yufeng is not configured', async () => {
    vi.mocked(getMessengerYufengConfig).mockResolvedValueOnce(null);
    const client = await new MessengerYufengBinder().createClient();
    expect(client).toBeNull();
    expect(YufengWebhookClient).not.toHaveBeenCalled();
  });

  it('builds a YufengWebhookClient from the DB-backed credentials', async () => {
    const fakeClient = { id: 'client' };
    vi.mocked(YufengWebhookClient).mockImplementation(function () {
      return fakeClient as any;
    });

    const client = await new MessengerYufengBinder().createClient();

    expect(client).toBe(fakeClient);
    expect(YufengWebhookClient).toHaveBeenCalledWith(
      {
        applicationId: 'bot-10001',
        credentials: { botId: 'bot-10001', botToken: 'yf-bot-token' },
        platform: 'yufeng',
        settings: {},
      },
      { appUrl: 'https://app.example.com' },
    );
  });
});

describe('MessengerYufengBinder.handleUnlinkedMessage', () => {
  it('issues a yufeng link token and sends the verify-im URL as B4 text', async () => {
    await new MessengerYufengBinder().handleUnlinkedMessage({
      authorUserId: '20001',
      authorUserName: 'lichao',
      chatId: 'chat-1',
    });

    expect(issueLinkToken).toHaveBeenCalledWith({
      platform: 'yufeng',
      platformUserId: '20001',
      platformUsername: 'lichao',
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [chatId, html] = sendMessage.mock.calls[0];
    expect(chatId).toBe('chat-1');
    expect(html).toContain(
      'https://app.example.com/verify-im?im_type=yufeng&amp;im_user_id=20001&amp;random_id=rand-yf-1',
    );
    expect(html).toContain('/agents &lt;n&gt;');
  });

  it('sends a temporary-unavailable notice when the link token cannot be issued', async () => {
    vi.mocked(issueLinkToken).mockRejectedValueOnce(new Error('redis down'));

    await expect(
      new MessengerYufengBinder().handleUnlinkedMessage({
        authorUserId: '20001',
        chatId: 'chat-1',
      }),
    ).resolves.toBeUndefined();

    expect(sendMessage).toHaveBeenCalledWith(
      'chat-1',
      expect.stringContaining('temporarily unavailable'),
    );
  });

  it('does nothing when yufeng is not configured', async () => {
    vi.mocked(getMessengerYufengConfig).mockResolvedValueOnce(null);

    await new MessengerYufengBinder().handleUnlinkedMessage({
      authorUserId: '20001',
      chatId: 'chat-1',
    });

    expect(issueLinkToken).not.toHaveBeenCalled();
    expect(YufengApi).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('MessengerYufengBinder.notifyLinkSuccess', () => {
  it('sends the bound confirmation with the text /agents hint', async () => {
    await new MessengerYufengBinder().notifyLinkSuccess({ platformUserId: '20001' });

    expect(sendMessage).toHaveBeenCalledWith(
      '20001',
      expect.stringContaining('Linked successfully'),
    );
    expect(sendMessage.mock.calls[0][1]).toContain('/agents &lt;n&gt;');
  });

  it('mentions the active agent with escaped HTML markup', async () => {
    await new MessengerYufengBinder().notifyLinkSuccess({
      activeAgentName: 'A <B> & Co',
      platformUserId: '20001',
    });

    expect(sendMessage.mock.calls[0][1]).toContain('Active agent: <b>A &lt;B&gt; &amp; Co</b>');
  });

  it('does nothing when yufeng is not configured', async () => {
    vi.mocked(getMessengerYufengConfig).mockResolvedValueOnce(null);

    await new MessengerYufengBinder().notifyLinkSuccess({ platformUserId: '20001' });

    expect(YufengApi).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('MessengerYufengBinder.sendDmText', () => {
  it('escapes HTML in plain text replies before B4', async () => {
    await new MessengerYufengBinder().sendDmText('chat-9', 'Try /agents <n> & <b>');

    expect(YufengApi).toHaveBeenCalledWith('yf-bot-token');
    expect(sendMessage).toHaveBeenCalledWith('chat-9', 'Try /agents &lt;n&gt; &amp; &lt;b&gt;');
  });

  it('logs and swallows B4 failures', async () => {
    sendMessage.mockRejectedValueOnce(new Error('upstream 500'));

    await expect(new MessengerYufengBinder().sendDmText('chat-9', 'hi')).resolves.toBeUndefined();
  });
});

describe('MessengerYufengBinder optional capabilities', () => {
  it('omits sendAgentPicker and replyPrivately so commands stay on the text path', () => {
    const binder = new MessengerYufengBinder();
    expect('sendAgentPicker' in binder).toBe(false);
    expect('replyPrivately' in binder).toBe(false);
  });
});
