import debug from 'debug';

import { YUFENG_MAX_TEXT_LENGTH, type YufengErrorCode } from './protocol';

const log = debug('bot-platform:yufeng:api');

/**
 * 御风网关基址（v6 C1）。未配置时 yufeng 渠道不可出站——出站调用直接抛错，
 * 与 TELEGRAM_API_BASE_URL 的 inline 读取方式一致（ponytail: 现有模式就是
 * process.env 直读，未走 packages/env 注册；惰性读取让单测能切 env）。
 */
const yufengApiBase = (): string =>
  process.env.YUFENG_API_BASE_URL?.trim().replace(/\/$/, '') || '';

/**
 * v6 B0：御风必须在 8 秒内响应；超时视为失败重试一次。
 * 每次尝试各自独立计时（`AbortSignal.timeout`），429 等待不计入第二次尝试。
 */
const YUFENG_FETCH_TIMEOUT_MS = 8000;
/** 429 退避上限，防止 retry_after 异常巨大拖死回复链。 */
const MAX_RETRY_AFTER_MS = 30_000;

const isTransientNetworkError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    error.message.includes('fetch failed') ||
    error.message.includes('ECONNRESET') ||
    error.message.includes('ECONNREFUSED') ||
    error.message.includes('socket hang up')
  );
};

/** 出站 API 错误：`error.code` 是机器可读的降级依据（v6 B0.1）。 */
export class YufengApiError extends Error {
  readonly code: YufengErrorCode | 'internal';
  readonly retryAfterMs?: number;
  readonly status: number;

  constructor(
    status: number,
    code: YufengErrorCode | 'internal',
    message: string,
    retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'YufengApiError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
    this.status = status;
  }
}

/** B1 回包：bot 身份，`bot_id` 必须与渠道配置一致才算有效凭证。 */
export interface YufengBotIdentity {
  bot_id: string;
  name?: string;
  username?: string;
}

export interface YufengButton {
  label: string;
  payload?: string;
  url?: string;
}

export interface YufengCommand {
  command: string;
  description: string;
}

export const hasYufengApiBase = (): boolean => yufengApiBase() !== '';

export class YufengApi {
  private readonly botToken: string;

  constructor(botToken: string) {
    this.botToken = botToken;
  }

  // --- B1–B8 ---------------------------------------------------------------

  /** B1：凭证是否是活的（保存渠道凭证时由 `validateCredentials` 调用）。 */
  async getMe(): Promise<YufengBotIdentity> {
    log('getMe');
    return (await this.request('GET', '/v1/bots/me')) as YufengBotIdentity;
  }

  /** B2：注册 webhook（幂等，以最后一次为准）。401 自愈也走这里。 */
  async setWebhook(url: string, secretToken: string): Promise<void> {
    log('setWebhook: url=%s', url);
    await this.request('PUT', '/v1/bots/me/webhook', {
      // 一期仅订阅收件事件；按钮回调（callback.pressed）二期启用时再加。
      events: ['message.created'],
      secret_token: secretToken,
      webhook_url: url,
    });
  }

  /** B3：注销 webhook；204。失败只记日志（调用方决定）。 */
  async deleteWebhook(): Promise<void> {
    log('deleteWebhook');
    await this.request('DELETE', '/v1/bots/me/webhook');
  }

  /** B4：发消息（`message_id` 必须回，B5 全靠它定位）。 */
  async sendMessage(chatId: string, text: string, buttons?: YufengButton[][]): Promise<string> {
    log('sendMessage: chatId=%s', chatId);
    if (!text.trim()) throw new Error('Yufeng API sendMessage skipped: text is empty');
    const data = (await this.request('POST', `/v1/chats/${encodeURIComponent(chatId)}/messages`, {
      markup: 'html',
      text: this.truncate(text),
      ...(buttons ? { buttons } : {}),
    })) as { message_id?: string };
    if (!data.message_id) {
      // ponytail: 2xx 缺 message_id 无法做 B5 编辑，按空 id 继续而不是失败。
      console.warn('[yufeng] sendMessage 2xx response is missing message_id; edits will degrade');
      return '';
    }
    return data.message_id;
  }

  /** B5：全量改写一条消息（流式打字机 + 卡片重绘）。 */
  async editMessage(
    chatId: string,
    messageId: string,
    text: string,
    buttons?: YufengButton[][],
  ): Promise<void> {
    log('editMessage: chatId=%s messageId=%s', chatId, messageId);
    await this.request(
      'PATCH',
      `/v1/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`,
      {
        markup: 'html',
        text: this.truncate(text),
        ...(buttons ? { buttons } : {}),
      },
    );
  }

  /** B6：正在输入；没有关键错误，chat_not_found 也直接忽略。 */
  async sendTyping(chatId: string): Promise<void> {
    log('sendTyping: chatId=%s', chatId);
    try {
      await this.request('POST', `/v1/chats/${encodeURIComponent(chatId)}/typing`, {});
    } catch (error) {
      if (error instanceof YufengApiError && error.code === 'chat_not_found') return;
      throw error;
    }
  }

  /** B7：注册命令菜单；失败记日志（调用方决定），不打断启动。 */
  async setCommands(commands: YufengCommand[]): Promise<void> {
    log('setCommands: %d commands', commands.length);
    await this.request('PUT', '/v1/bots/me/commands', { commands });
  }

  /** B8：按钮应答（30 秒时效）。失败不回滚——切换动作在服务端已完成。 */
  async answerCallback(callbackId: string, text?: string): Promise<void> {
    log('answerCallback: id=%s', callbackId);
    await this.request(
      'POST',
      `/v1/callbacks/${encodeURIComponent(callbackId)}/answer`,
      text ? { text } : {},
    );
  }

  // --- B0 通用请求器 ---------------------------------------------------------

  private truncate(text: string): string {
    if (text.length <= YUFENG_MAX_TEXT_LENGTH) return text;
    let cut = text.slice(0, YUFENG_MAX_TEXT_LENGTH - 3);
    // 不在 HTML 标签中间截断：去掉末尾未闭合的 `<...` 片段。
    const lastOpen = cut.lastIndexOf('<');
    if (lastOpen > cut.lastIndexOf('>')) cut = cut.slice(0, lastOpen);
    return `${cut}...`;
  }

  /**
   * 成败只看 HTTP 状态码：2xx=成功（200 解析 JSON / 204 无 body）；非 2xx 解析
   * 统一错误信封并抛 `YufengApiError`。每次尝试独立 8 秒超时；瞬时网络错误
   * 立即重试一次；429（body code 或 HTTP 状态）等 `retry_after`/`Retry-After`
   * 秒后重试一次。
   */
  private async request(
    method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    const base = yufengApiBase();
    if (!base) {
      throw new YufengApiError(
        0,
        'internal',
        'YUFENG_API_BASE_URL is not configured; the yufeng channel cannot send outbound requests',
      );
    }

    const attempt = async (): Promise<unknown> => {
      const response = await fetch(`${base}${path}`, {
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          Authorization: `Bearer ${this.botToken}`,
        },
        method,
        signal: AbortSignal.timeout(YUFENG_FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw await this.toApiError(path, response);
      }
      // 200 带 JSON / 204 无 body——成败只看状态码，body 不参与判定。
      if (response.status === 204) return {};
      const text = await response.text();
      if (!text) return {};
      try {
        return JSON.parse(text);
      } catch {
        return {};
      }
    };

    try {
      return await attempt();
    } catch (error) {
      if (
        error instanceof YufengApiError &&
        (error.status === 429 || error.code === 'rate_limited')
      ) {
        const wait = Math.min(error.retryAfterMs ?? 5000, MAX_RETRY_AFTER_MS);
        log('rate limited, waiting %dms then retrying once: %s', wait, path);
        await new Promise((resolve) => setTimeout(resolve, wait));
        return await attempt();
      }
      if (!isTransientNetworkError(error)) throw error;
      log('transient network error, retrying once: %s %O', path, error);
      return await attempt();
    }
  }

  /**
   * 非 2xx → 解析 `{error:{code,message,retry_after}}` 信封；坏 body 归一 internal。
   * 429 且 body code 未给出时归一 `rate_limited`；body 无 `retry_after` 时回退
   * 读取 HTTP `Retry-After` 头（秒）。
   */
  private async toApiError(path: string, response: Response): Promise<YufengApiError> {
    const raw = await response.text().catch(() => '');
    let code: YufengErrorCode | 'internal' = 'internal';
    let message = `${response.status} ${raw.slice(0, 300)}`;
    let retryAfterMs: number | undefined;

    try {
      const parsed = JSON.parse(raw) as {
        error?: { code?: string; message?: string; retry_after?: number };
      };
      if (parsed.error?.code) code = parsed.error.code as YufengErrorCode | 'internal';
      if (parsed.error?.message) message = parsed.error.message;
      if (typeof parsed.error?.retry_after === 'number') {
        retryAfterMs = parsed.error.retry_after * 1000;
      }
    } catch {
      // 保持默认 internal。
    }

    if (response.status === 429) {
      if (code === 'internal') code = 'rate_limited';
      if (retryAfterMs === undefined) {
        const header = response.headers.get('Retry-After');
        const seconds = Number(header);
        if (header !== null && Number.isFinite(seconds) && seconds >= 0) {
          retryAfterMs = seconds * 1000;
        }
      }
    }

    log('Yufeng API error: path=%s status=%d code=%s', path, response.status, code);
    return new YufengApiError(response.status, code, message, retryAfterMs);
  }
}
