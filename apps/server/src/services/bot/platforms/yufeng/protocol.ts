import { z } from 'zod';

/**
 * 御风 IM 原生协议（v6）— 见本目录 protocol-spec（S2 落仓库）与 v6 集成文档。
 *
 * 双向各一条通道：御风把用户事件 POST 到 `/api/agent/webhooks/yufeng/<bot_id>`
 * （统一事件信封），LobeHub 用 REST 指令调御风网关（B1–B8，见 `api.ts`）。
 * 成败只看 HTTP 状态码；错误一律 `{ error: { code, message } }` 信封。
 */

export const YUFENG_PLATFORM_ID = 'yufeng';

/** 推送口令请求头（头名大小写不敏感，值大小写敏感）。 */
export const YUFENG_SECRET_HEADER = 'X-Yufeng-Secret-Token';

/** 御风消息正文上限；超长由出站侧截断。 */
export const YUFENG_MAX_TEXT_LENGTH = 4096;

/** 入站事件 body 上限（文本消息 + 信封；一期无媒体，256KB 足够）。 */
export const YUFENG_MAX_BODY_BYTES = 256 * 1024;

// ---------------------------------------------------------------------------
// 入站：御风 → LobeHub（A2 / A3 统一事件信封）
// ---------------------------------------------------------------------------

const YufengSenderSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  username: z.string().optional(),
});

const YufengMessageDataSchema = z.object({
  chat_id: z.string().min(1),
  message_id: z.string().min(1),
  sender: YufengSenderSchema,
  sent_at: z.string().optional(),
  /** 用户原话，1–4096 字。 */
  text: z.string().min(1).max(YUFENG_MAX_TEXT_LENGTH),
});

const YufengCallbackDataSchema = z.object({
  callback_id: z.string().min(1),
  chat_id: z.string().min(1),
  message_id: z.string().min(1),
  /** ≤64 字节的按钮暗号（含 messenger: 前缀），照抄不解析。 */
  payload: z.string().min(1).max(64),
  sender: YufengSenderSchema,
});

const YufengEventBaseSchema = {
  event_id: z.string().min(1).max(255),
  occurred_at: z.string().min(1),
};

export const YufengEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...YufengEventBaseSchema,
    data: YufengMessageDataSchema,
    type: z.literal('message.created'),
  }),
  z.object({
    ...YufengEventBaseSchema,
    data: YufengCallbackDataSchema,
    type: z.literal('callback.pressed'),
  }),
]);

export type YufengSender = z.infer<typeof YufengSenderSchema>;
export type YufengMessageData = z.infer<typeof YufengMessageDataSchema>;
export type YufengCallbackData = z.infer<typeof YufengCallbackDataSchema>;
export type YufengEvent = z.infer<typeof YufengEventSchema>;

/** 把 zod 缺字段问题归一到 v6 的 `missing_field` 错误码。 */
export const firstMissingField = (issues: z.ZodIssue[]): string | undefined => {
  const required = issues.find((issue) => issue.code === 'invalid_type');
  return required ? required.path.join('.') : undefined;
};

// ---------------------------------------------------------------------------
// 出站错误码（B0.1 表，8 个接口共用）
// ---------------------------------------------------------------------------

export const YUFENG_ERROR_CODES = [
  'callback_not_found',
  'chat_not_found',
  'command_invalid',
  'invalid_token',
  'invalid_webhook_url',
  'message_not_found',
  'not_modified',
  'rate_limited',
  'recipient_blocked',
  'text_empty',
  'text_invalid_markup',
] as const;

export type YufengErrorCode = (typeof YUFENG_ERROR_CODES)[number];

// ---------------------------------------------------------------------------
// Thread id：`yufeng:{botId}:{chatId}`
//
// botId 必须在 thread 身份里：chat_id 只在单个 bot 内唯一，两个 yufeng bot
// 收到同一个 chat_id 会共享一条 thread，AgentBridgeService 的活跃 thread
// 守卫会把第二条消息当重复静默丢弃。一期全是私聊（isDM 恒真）。
// ---------------------------------------------------------------------------

export interface YufengThread {
  botId: string;
  chatId: string;
}

export const encodeYufengThreadId = ({ botId, chatId }: YufengThread) =>
  [YUFENG_PLATFORM_ID, encodeURIComponent(botId), encodeURIComponent(chatId)].join(':');

export const decodeYufengThreadId = (platformThreadId: string): YufengThread => {
  const [platform, botId, chatId] = platformThreadId.split(':');
  if (platform !== YUFENG_PLATFORM_ID || !botId || !chatId) {
    // 裸 id（如 REST 调用方的 channelId）：botId 置空串，由调用方兜底。
    return { botId: '', chatId: platformThreadId };
  }
  return { botId: decodeURIComponent(botId), chatId: decodeURIComponent(chatId) };
};
