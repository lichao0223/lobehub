import type {
  Adapter,
  AdapterPostableMessage,
  ChatInstance,
  EmojiValue,
  FetchOptions,
  FetchResult,
  FormattedContent,
  Logger,
  RawMessage,
  Root,
  ThreadInfo,
  WebhookOptions,
} from 'chat';
import { BaseFormatConverter, Message, parseMarkdown, stringifyMarkdown } from 'chat';
import debug from 'debug';

import { YufengApi, YufengApiError } from './api';
import { YufengEventDeduper } from './dedup';
import { verifyYufengSecretToken } from './helpers';
import { markdownToYufengHTML, stripYufengHTML } from './markdownToHTML';

import {
  type YufengCallbackData,
  type YufengEvent,
  type YufengMessageData,
  type YufengThread,
  YUFENG_MAX_BODY_BYTES,
  YUFENG_PLATFORM_ID,
  YUFENG_SECRET_HEADER,
  YufengEventSchema,
  decodeYufengThreadId,
  encodeYufengThreadId,
  firstMissingField,
} from './protocol';

const log = debug('bot-platform:yufeng:adapter');

/** Markdown in, HTML out (v6 B4/B5 `markup:"html"`); edits degrade to plain text on parse failure. */
class YufengFormatConverter extends BaseFormatConverter {
  fromAst(ast: Root): string {
    return stringifyMarkdown(ast);
  }

  toAst(text: string): Root {
    return parseMarkdown(text.trim());
  }
}

const json = (status: number, code: string, message: string): Response =>
  Response.json({ error: { code, message } }, { status });

/**
 * Reads the inbound body without ever buffering more than `limit` bytes
 * (same scheme as the custom webhook platform's adapter).
 */
const readBodyWithinLimit = async (
  request: Request,
  limit: number,
): Promise<{ body: string; ok: true } | { ok: false }> => {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) return { ok: false };

  if (!request.body) return { body: '', ok: true };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      received += value.byteLength;
      if (received > limit) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }

      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false };
  }

  return {
    body: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8'),
    ok: true,
  };
};

export interface YufengAdapterOptions {
  botId: string;
  botToken: string;
}

/**
 * Chat SDK adapter for the native Yufeng channel (v6).
 *
 * Owns inbound verification (timing-safe `X-Yufeng-Secret-Token`), envelope
 * validation, `event_id` dedupe (24h TTL) and fan-out to the Chat SDK, and
 * outbound B4/B5/B6 posts through the gateway REST API.
 */
export class YufengAdapter implements Adapter<YufengThread, YufengEvent> {
  readonly name = YUFENG_PLATFORM_ID;

  private readonly api: YufengApi;
  private readonly botId: string;
  private readonly deduper = new YufengEventDeduper();
  private readonly formatConverter = new YufengFormatConverter();
  private readonly secretToken: string;
  private _userName = '';
  private chat!: ChatInstance;
  private logger!: Logger;

  constructor(options: YufengAdapterOptions & { secretToken: string }) {
    this.botId = options.botId;
    this.secretToken = options.secretToken;
    this.api = new YufengApi(options.botToken);
  }

  get botUserId(): string {
    return this.botId;
  }

  get userName(): string {
    return this._userName || this.botId;
  }

  async initialize(chat: ChatInstance): Promise<void> {
    this.chat = chat;
    this.logger = chat.getLogger(this.name);
    this._userName = chat.getUserName();
  }

  // ------------------------------------------------------------------
  // A1–A3：入站 webhook
  // ------------------------------------------------------------------

  async handleWebhook(request: Request, options?: WebhookOptions): Promise<Response> {
    if (request.method !== 'POST') {
      return json(405, 'method_not_allowed', 'only POST is accepted');
    }

    const read = await readBodyWithinLimit(request, YUFENG_MAX_BODY_BYTES);
    if (!read.ok) {
      return json(400, 'invalid_json', 'request body exceeds the size limit');
    }
    const body = read.body;

    // A1：口令缺失/不匹配 → 401，事件一个字节都不处理。
    if (!this.verifySecret(request.headers.get(YUFENG_SECRET_HEADER))) {
      this.logger?.warn('yufeng webhook rejected: missing or invalid secret token');
      return json(401, 'unauthorized', 'missing or invalid X-Yufeng-Secret-Token');
    }

    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      return json(400, 'invalid_json', 'body is not valid JSON');
    }

    const parsed = YufengEventSchema.safeParse(raw);
    if (!parsed.success) {
      const missing = firstMissingField(parsed.error.issues);
      return json(
        400,
        missing ? 'missing_field' : 'invalid_json',
        missing
          ? `required field ${missing} is missing`
          : parsed.error.issues
              .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
              .join('; '),
      );
    }

    const event = parsed.data;

    // 去重：bot_id + event_id，24h 窗口。重复事件照常回 200，但被忽略。
    if (!this.deduper.claim(this.botId, event.event_id)) {
      log('duplicate event ignored: %s', event.event_id);
      return new Response(null, { status: 200 });
    }

    if (event.type === 'message.created') {
      this.dispatchMessageEvent(event.data, options);
    } else {
      this.dispatchCallbackEvent(event.data, options);
    }

    // 先回再干：200 只表示「收到了」。
    return new Response(null, { status: 200 });
  }

  private verifySecret(received: string | null): boolean {
    return verifyYufengSecretToken(received, this.secretToken);
  }

  private dispatchMessageEvent(data: YufengMessageData, options?: WebhookOptions): void {
    const threadId = encodeYufengThreadId({ botId: this.botId, chatId: data.chat_id });
    const task = (async () => {
      const message = this.buildMessage(data, threadId);
      this.chat.processMessage(this, threadId, message, options);
    })().catch((error) => {
      log('failed to dispatch message.created: %O', error);
    });
    options?.waitUntil?.(task);
  }

  private dispatchCallbackEvent(data: YufengCallbackData, options?: WebhookOptions): void {
    const threadId = encodeYufengThreadId({ botId: this.botId, chatId: data.chat_id });
    // B8 应答只反馈「点过了」；失败不回滚，切换动作由消息管道完成。
    const ack = this.api
      .answerCallback(data.callback_id)
      .catch((error) => log('answerCallback failed: %O', error));
    const task = (async () => {
      const message = this.buildCallbackMessage(data, threadId);
      this.chat.processMessage(this, threadId, message, options);
    })().catch((error) => {
      log('failed to dispatch callback.pressed: %O', error);
    });
    options?.waitUntil?.(ack);
    options?.waitUntil?.(task);
  }

  /** callback.pressed → 一条以 payload 为文本的消息（暗号照抄，不解析）。 */
  private buildCallbackMessage(data: YufengCallbackData, threadId: string): Message {
    return new Message({
      attachments: [],
      author: {
        fullName: data.sender.name || data.sender.id,
        isBot: false,
        isMe: false,
        userId: data.sender.id,
        userName: data.sender.name || data.sender.id,
      },
      formatted: parseMarkdown(data.payload),
      id: `${threadId}#cb:${data.callback_id}`,
      isMention: true,
      metadata: { dateSent: new Date(), edited: false },
      raw: data,
      text: data.payload,
      threadId,
    });
  }

  // ------------------------------------------------------------------
  // B4 / B5 / B6：出站
  // ------------------------------------------------------------------

  async postMessage(
    threadId: string,
    message: AdapterPostableMessage,
  ): Promise<RawMessage<YufengEvent>> {
    const text = markdownToYufengHTML(this.formatConverter.renderPostable(message).trimEnd());
    if (!text.trim()) {
      return { id: '', raw: {} as never, threadId };
    }
    const { chatId } = decodeYufengThreadId(threadId);
    const messageId = await this.sendWithFallback(chatId, text);
    return { id: messageId, raw: {} as never, threadId };
  }

  async editMessage(
    threadId: string,
    messageId: string,
    message: AdapterPostableMessage,
  ): Promise<RawMessage<YufengEvent>> {
    const text = markdownToYufengHTML(this.formatConverter.renderPostable(message).trimEnd());
    const { chatId } = decodeYufengThreadId(threadId);
    try {
      await this.api.editMessage(chatId, messageId, text);
      return { id: messageId, raw: {} as never, threadId };
    } catch (error) {
      // B5 关键降级（v6 B0.1）：
      // - not_modified：静默忽略，流式收尾常见，正常路径。
      // - message_not_found：放弃编辑，改 B4 新发，用户照样收到回答。
      // - text_invalid_markup：去标记纯文本重发一次。
      if (error instanceof YufengApiError) {
        if (error.code === 'not_modified') return { id: messageId, raw: {} as never, threadId };
        if (error.code === 'message_not_found') {
          log('edit failed (message_not_found), falling back to create: %s', messageId);
          const newId = await this.sendWithFallback(chatId, text);
          return { id: newId, raw: {} as never, threadId };
        }
        if (error.code === 'text_invalid_markup') {
          log('markup rejected, retrying as plain text');
          await this.api.editMessage(chatId, messageId, stripYufengHTML(text));
          return { id: messageId, raw: {} as never, threadId };
        }
      }
      throw error;
    }
  }

  /** B4 + `text_invalid_markup` 降级（纯文本重发一次）。 */
  private async sendWithFallback(chatId: string, text: string): Promise<string> {
    try {
      return await this.api.sendMessage(chatId, text);
    } catch (error) {
      if (error instanceof YufengApiError && error.code === 'text_invalid_markup') {
        log('markup rejected on create, retrying as plain text');
        return await this.api.sendMessage(chatId, stripYufengHTML(text));
      }
      throw error;
    }
  }

  async startTyping(threadId: string): Promise<void> {
    const { chatId } = decodeYufengThreadId(threadId);
    await this.api.sendTyping(chatId);
  }

  // ------------------------------------------------------------------
  // 不在 v6 一期协议面的接口（C4）：reaction / 历史拉取
  // ------------------------------------------------------------------

  async addReaction(_threadId: string, _messageId: string, _emoji: EmojiValue | string) {}

  async removeReaction(_threadId: string, _messageId: string, _emoji: EmojiValue | string) {}

  async deleteMessage(_threadId: string, _messageId: string): Promise<void> {}

  async fetchMessages(
    _threadId: string,
    _options?: FetchOptions,
  ): Promise<FetchResult<YufengEvent>> {
    return { messages: [], nextCursor: undefined };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    return {
      channelId: threadId,
      id: threadId,
      isDM: true,
      metadata: { ...decodeYufengThreadId(threadId) },
    };
  }

  // ------------------------------------------------------------------
  // Message 构造与 thread id
  // ------------------------------------------------------------------

  parseMessage(raw: YufengEvent, threadId?: string): Message<YufengEvent> {
    const data = raw.data as YufengMessageData;
    const resolvedThreadId =
      threadId ?? encodeYufengThreadId({ botId: this.botId, chatId: data.chat_id });
    return this.buildMessage(data, resolvedThreadId);
  }

  private buildMessage(data: YufengMessageData, resolvedThreadId: string): Message<YufengEvent> {
    return new Message({
      attachments: [],
      author: {
        fullName: data.sender.name || data.sender.id,
        isBot: false,
        isMe: false,
        userId: data.sender.id,
        userName: data.sender.name || data.sender.id,
      },
      formatted: parseMarkdown(data.text),
      // chat-sdk 按 message id 去重，而御风的 message_id 只在 chat 内唯一：
      // 用 thread 作用域后的 id 全局唯一。
      id: `${resolvedThreadId}#${data.message_id}`,
      isMention: true,
      metadata: { dateSent: data.sent_at ? new Date(data.sent_at) : new Date(), edited: false },
      raw: { data, event_id: '', occurred_at: '', type: 'message.created' } as YufengEvent,
      text: data.text,
      threadId: resolvedThreadId,
    });
  }

  encodeThreadId(data: YufengThread): string {
    return encodeYufengThreadId(data);
  }

  decodeThreadId(threadId: string): YufengThread {
    return decodeYufengThreadId(threadId);
  }

  channelIdFromThreadId(threadId: string): string {
    return threadId;
  }

  isDM(_threadId: string): boolean {
    return true;
  }

  renderFormatted(content: FormattedContent): string {
    return this.formatConverter.fromAst(content);
  }
}
