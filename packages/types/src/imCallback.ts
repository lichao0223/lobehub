/**
 * Yufeng IM hub callback protocol v1 (CLOUD-IM-HUB-CALLBACK) — shared literals.
 *
 * After a personal-agent run started by `POST /api/v1/im/messages` reaches a
 * terminal state, the Hub POSTs one event JSON (no message body) to the fixed
 * callback URL provided by the IM server. The receiver dedupes by `eventId`
 * and links the reply by `assistantMessageId`.
 */

/** The `status` an event carries; an `abandoned` run is reported as `failed`. */
export const IM_CALLBACK_EVENT_STATUSES = ['completed', 'failed', 'cancelled'] as const;
export type ImCallbackEventStatus = (typeof IM_CALLBACK_EVENT_STATUSES)[number];

/** Where a row of the callback outbox is in its delivery lifecycle. */
export const IM_CALLBACK_STATES = [
  'awaiting',
  'pending',
  'delivered',
  'stopped',
  'exhausted',
] as const;
export type ImCallbackState = (typeof IM_CALLBACK_STATES)[number];

/**
 * The `VERSION` header value. The IM gateway refuses a request without a
 * version it knows (401 before the callback endpoint runs).
 */
export const IM_CALLBACK_VERSION = '1.0.0';

/** Wait before retry n+1: 5s → 30s → 2min → 10min → 30min → 2h → 6h → 12h. */
export const IM_CALLBACK_BACKOFF_MS = [
  5_000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000,
] as const;

/** "最多再试 8 次": the first attempt plus 8 retries, after which the event stays kept. */
export const IM_CALLBACK_MAX_RETRIES = 8;

/** The JSON body of one callback delivery; `assistantMessageId` is absent for `cancelled`. */
export interface ImCallbackEvent {
  agentId: string;
  assistantMessageId?: string;
  clientMessageId: string;
  eventId: string;
  externalUserId: string;
  occurredAt: string;
  operationId: string;
  status: ImCallbackEventStatus;
  topicId: string;
  userMessageId: string;
}
