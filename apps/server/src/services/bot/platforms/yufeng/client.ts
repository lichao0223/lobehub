import debug from 'debug';

import {
  BOT_RUNTIME_STATUSES,
  getRuntimeStatusErrorMessage,
  updateBotRuntimeStatus,
} from '@/server/services/gateway/runtimeStatus';

import {
  type BotPlatformRuntimeContext,
  type BotProviderConfig,
  ClientFactory,
  messengerContentText,
  type PlatformClient,
  type PlatformMessenger,
  type UsageStats,
  type ValidationResult,
} from '../types';
import { formatUsageStats } from '../utils';

import { YufengApi, YufengApiError, hasYufengApiBase } from './api';
import { YufengAdapter } from './adapter';
import { resolveYufengSecretToken } from './helpers';
import { markdownToYufengHTML } from './markdownToHTML';
import { decodeYufengThreadId } from './protocol';

const log = debug('bot-platform:yufeng:bot');

const parseYufengMessageId = (compositeId: string): string => {
  const hashIdx = compositeId.lastIndexOf('#');
  return hashIdx !== -1 ? compositeId.slice(hashIdx + 1) : compositeId;
};

export class YufengWebhookClient implements PlatformClient {
  readonly id = 'yufeng';
  readonly applicationId: string;

  private config: BotProviderConfig;
  private context: BotPlatformRuntimeContext;

  constructor(config: BotProviderConfig, context: BotPlatformRuntimeContext) {
    this.config = config;
    this.context = context;
    this.applicationId = config.credentials.botId;
  }

  // --- Lifecycle（B2 注册 / B3 注销） ---

  async start(): Promise<void> {
    log('Starting YufengBot appId=%s', this.applicationId);
    await updateBotRuntimeStatus({
      applicationId: this.applicationId,
      platform: this.id,
      status: BOT_RUNTIME_STATUSES.starting,
    });

    try {
      const webhookUrl = await this.registerWebhook();
      await updateBotRuntimeStatus({
        applicationId: this.applicationId,
        platform: this.id,
        status: BOT_RUNTIME_STATUSES.connected,
      });
      log('YufengBot appId=%s started, webhook=%s', this.applicationId, webhookUrl);
    } catch (error) {
      await updateBotRuntimeStatus({
        applicationId: this.applicationId,
        errorMessage: getRuntimeStatusErrorMessage(error),
        platform: this.id,
        status: BOT_RUNTIME_STATUSES.failed,
      });
      throw error;
    }
  }

  /**
   * 401 自愈（A2）：入站口令校验失败说明御风网关仍按旧口令投递，
   * 重新调 B2 下发派生口令。调用限频由 BotMessageRouter 负责。
   */
  async reconcileWebhook(): Promise<void> {
    const webhookUrl = await this.registerWebhook();
    log('YufengBot appId=%s webhook re-registered, webhook=%s', this.applicationId, webhookUrl);
  }

  async stop(): Promise<void> {
    log('Stopping YufengBot appId=%s', this.applicationId);
    try {
      await new YufengApi(this.config.credentials.botToken).deleteWebhook();
      log('YufengBot appId=%s webhook deleted', this.applicationId);
    } catch (error) {
      log('Failed to delete webhook for appId=%s: %O', this.applicationId, error);
    } finally {
      await updateBotRuntimeStatus({
        applicationId: this.applicationId,
        platform: this.id,
        status: BOT_RUNTIME_STATUSES.disconnected,
      });
    }
  }

  private async registerWebhook(): Promise<string> {
    const baseUrl = (this.context.appUrl || '').trim().replace(/\/$/, '');
    const webhookUrl = `${baseUrl}/api/agent/webhooks/yufeng/${this.applicationId}`;
    await new YufengApi(this.config.credentials.botToken).setWebhook(
      webhookUrl,
      resolveYufengSecretToken(this.config.credentials.botToken),
    );
    return webhookUrl;
  }

  // --- Runtime Operations ---

  createAdapter(): Record<string, any> {
    return {
      yufeng: new YufengAdapter({
        botId: this.applicationId,
        botToken: this.config.credentials.botToken,
        secretToken: resolveYufengSecretToken(this.config.credentials.botToken),
      }),
    };
  }

  getMessenger(platformThreadId: string): PlatformMessenger {
    const api = new YufengApi(this.config.credentials.botToken);
    const { chatId } = decodeYufengThreadId(platformThreadId);
    const html = (content: Parameters<typeof messengerContentText>[0]): string =>
      markdownToYufengHTML(messengerContentText(content));

    return {
      addReaction: async () => {},
      createMessage: async (content) => {
        await api.sendMessage(chatId, html(content));
      },
      // B5 降级（v6 B0.1）：not_modified 视为成功；message_not_found 改 B4 新发。
      editMessage: async (messageId, content) => {
        const text = html(content);
        try {
          await api.editMessage(chatId, parseYufengMessageId(messageId), text);
        } catch (error) {
          if (error instanceof YufengApiError) {
            if (error.code === 'not_modified') return;
            if (error.code === 'message_not_found') {
              log('edit failed (message_not_found), falling back to create: %s', messageId);
              await api.sendMessage(chatId, text);
              return;
            }
          }
          throw error;
        }
      },
      removeReaction: async () => {},
      triggerTyping: () => api.sendTyping(chatId),
    };
  }

  async registerBotCommands(
    commands: Array<{ command: string; description: string }>,
  ): Promise<void> {
    const api = new YufengApi(this.config.credentials.botToken);
    await api.setCommands(
      commands.map((c) => ({ command: c.command, description: c.description })),
    );
    log('YufengBot appId=%s registered %d commands', this.applicationId, commands.length);
  }

  extractChatId(platformThreadId: string): string {
    return decodeYufengThreadId(platformThreadId).chatId;
  }

  parseMessageId(compositeId: string): string {
    return parseYufengMessageId(compositeId);
  }

  formatMarkdown(markdown: string): string {
    return markdownToYufengHTML(markdown);
  }

  formatReply(body: string, stats?: UsageStats): string {
    if (!stats || !this.config.settings?.showUsageStats) return body;
    return `${body}\n\n${formatUsageStats(stats)}`;
  }
}

export class YufengClientFactory extends ClientFactory {
  createClient(config: BotProviderConfig, context: BotPlatformRuntimeContext): PlatformClient {
    return new YufengWebhookClient(config, context);
  }

  /**
   * 校验 bot_id/bot_token + 网关基址，并用 B1 `/v1/bots/me` 确认
   * token 有效且归属该 bot_id（v6 B1：bot_id 必须与配置一致）。
   */
  async validateCredentials(credentials: Record<string, string>): Promise<ValidationResult> {
    const errors: Array<{ field: string; message: string }> = [];
    if (!credentials.botId) {
      errors.push({ field: 'botId', message: 'Bot ID is required' });
    }
    if (!credentials.botToken) {
      errors.push({ field: 'botToken', message: 'Bot Token is required' });
    }
    if (errors.length > 0) return { errors, valid: false };

    if (!hasYufengApiBase()) {
      return {
        errors: [
          {
            field: 'botToken',
            message:
              'YUFENG_API_BASE_URL is not configured; the Yufeng channel cannot send messages',
          },
        ],
        valid: false,
      };
    }

    try {
      const me = await new YufengApi(credentials.botToken).getMe();
      if (me.bot_id !== credentials.botId) {
        return {
          errors: [
            {
              field: 'botId',
              message: `Bot ID mismatch: token belongs to ${me.bot_id}`,
            },
          ],
          valid: false,
        };
      }
      return { valid: true };
    } catch (error) {
      log('validateCredentials failed: %O', error);
      return {
        errors: [{ field: 'botToken', message: 'Failed to authenticate with Yufeng gateway' }],
        valid: false,
      };
    }
  }
}
