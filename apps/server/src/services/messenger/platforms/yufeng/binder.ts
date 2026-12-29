import debug from 'debug';

import { getMessengerYufengConfig } from '@/config/messenger';
import { appEnv } from '@/envs/app';
import type { PlatformClient } from '@/server/services/bot/platforms';
import { YufengApi } from '@/server/services/bot/platforms/yufeng/api';
import { escapeHTML as escapeHtml } from '@/server/services/bot/platforms/yufeng/markdownToHTML';

import { issueLinkToken } from '../../linkTokenStore';
import type { MessengerPlatformBinder, UnlinkedMessageContext } from '../../types';

const log = debug('lobe-server:messenger:yufeng');

const buildVerifyImUrl = (params: {
  appUrl: string;
  platformUserId: string;
  randomId: string;
}): string => {
  const url = new URL('/verify-im', params.appUrl);
  url.searchParams.set('im_type', 'yufeng');
  url.searchParams.set('im_user_id', params.platformUserId);
  url.searchParams.set('random_id', params.randomId);
  url.searchParams.set('utm_source', 'messenger_yufeng');
  return url.toString();
};

const sendHtml = async (api: YufengApi, chatId: string, html: string): Promise<void> => {
  try {
    await api.sendMessage(chatId, html);
  } catch (error) {
    log('sendMessage failed: chatId=%s: %O', chatId, error);
  }
};

/**
 * Yufeng IM messenger binder (native v6 protocol).
 *
 * Single deployment-level bot whose credentials live in `system_bot_providers`,
 * read through `getMessengerYufengConfig()` on every call (30s in-process
 * cache). Inbound/outbound message plumbing rides the existing
 * `YufengWebhookClient` / `YufengAdapter` (B4 / B5 / B6 / B7 / A2).
 *
 * The v6 phase-1 protocol has no buttons, so `sendAgentPicker` is intentionally
 * left unset and `/agents` falls back to the numbered text list (`/agents <n>`).
 * `replyPrivately` is likewise unset: Yufeng has no native slash commands, so
 * every command arrives as a normal message and replies go through `sendDmText`.
 */
export class MessengerYufengBinder implements MessengerPlatformBinder {
  async createClient(): Promise<PlatformClient | null> {
    const config = await getMessengerYufengConfig();
    if (!config) return null;

    // Lazy: the client pulls in the Chat SDK adapter graph, which the platform
    // registry should not load until a Yufeng bot is actually used.
    const { YufengWebhookClient } = await import('@/server/services/bot/platforms/yufeng/client');

    return new YufengWebhookClient(
      {
        applicationId: config.botId,
        credentials: { botId: config.botId, botToken: config.botToken },
        platform: 'yufeng',
        settings: {},
      },
      { appUrl: appEnv.APP_URL },
    );
  }

  async handleUnlinkedMessage(ctx: UnlinkedMessageContext): Promise<void> {
    const config = await getMessengerYufengConfig();
    if (!config) return;

    const appUrl = appEnv.APP_URL;
    if (!appUrl) {
      log('handleUnlinkedMessage: APP_URL not set, cannot build verify-im link');
      return;
    }

    const api = new YufengApi(config.botToken);

    let randomId: string;
    try {
      randomId = await issueLinkToken({
        platform: 'yufeng',
        platformUserId: ctx.authorUserId,
        platformUsername: ctx.authorUserName,
      });
    } catch (error) {
      log('handleUnlinkedMessage: failed to issue link token: %O', error);
      await sendHtml(
        api,
        ctx.chatId,
        'LobeHub is temporarily unavailable. Please try again in a moment.',
      );
      return;
    }

    const verifyUrl = buildVerifyImUrl({
      appUrl,
      platformUserId: ctx.authorUserId,
      randomId,
    });

    const text = [
      'Welcome to LobeHub! 🤖',
      '',
      'To continue, link your Yufeng account to LobeHub. The link expires in 30 minutes:',
      '',
      verifyUrl,
      '',
      'After linking, send /agents anytime to list your agents and switch with /agents <n>.',
    ].join('\n');

    await sendHtml(api, ctx.chatId, escapeHtml(text));
  }

  async notifyLinkSuccess(params: {
    activeAgentName?: string;
    platformUserId: string;
    /** Ignored — Yufeng is a global-token bot, no tenant scoping needed. */
    tenantId?: string;
  }): Promise<void> {
    const config = await getMessengerYufengConfig();
    if (!config) return;

    const api = new YufengApi(config.botToken);
    const headline = '✅ Linked successfully! Your LobeHub account is now connected.';
    const tail = params.activeAgentName
      ? `\n\nActive agent: <b>${escapeHtml(params.activeAgentName)}</b>\n\nGo ahead and send your first message — send /agents any time to switch the active agent.`
      : '\n\nSend /agents to list your agents and switch with /agents &lt;n&gt;.';

    // ponytail: private chats in the v6 phase-1 shape use the user id as the
    // chat id (protocol-spec A2 example); if they ever diverge, the link flow
    // must remember the inbound chat_id so this confirmation can reach it.
    await sendHtml(api, params.platformUserId, `${escapeHtml(headline)}${tail}`);
  }

  async sendDmText(chatId: string, text: string): Promise<void> {
    const config = await getMessengerYufengConfig();
    if (!config) return;
    await sendHtml(new YufengApi(config.botToken), chatId, escapeHtml(text));
  }
}
