import { createHmac } from 'node:crypto';

import type { ImCallbackEvent } from '@lobechat/types';
import {
  IM_CALLBACK_BACKOFF_MS,
  IM_CALLBACK_MAX_RETRIES,
  IM_CALLBACK_VERSION,
} from '@lobechat/types';

/**
 * Yufeng IM hub callback protocol v1 (CLOUD-IM-HUB-CALLBACK) — the sender side.
 *
 * Every rule here comes from the protocol: the body carries no message text and
 * no nulls, the signature covers `v1\n<keyId>\n<timestamp>\n` followed by the
 * exact body bytes, and a retry re-signs those same bytes with a fresh
 * timestamp — never a re-serialized body. The `VERSION` header is required by
 * the IM gateway before the callback endpoint runs (it is not part of the
 * signature).
 */

export const IM_CALLBACK_CONTENT_TYPE = 'application/json; charset=utf-8';
export const IM_CALLBACK_TIMEOUT_MS = 5_000;
/** The protocol caps one event body at 16 KiB of uncompressed UTF-8 JSON. */
export const IM_CALLBACK_MAX_BODY_BYTES = 16 * 1024;

/** The protocol's `Identifier`: event ids and the ids echoed in the event. */
const IDENTIFIER = /^[A-Za-z0-9_-]{1,160}$/;
/** `X-Hub-Signature` payload: `v1=` + 64 lowercase hex characters. */
const SIGNATURE = /^v1=[0-9a-f]{64}$/;

export const isCallbackIdentifier = (value: string) => IDENTIFIER.test(value);

/**
 * The body exactly as it goes on the wire, serialized once per event.
 *
 * The key order is spelled out in one ordered list (never object enumeration
 * order), only string values are emitted — so no null and no field outside the
 * protocol can reach the wire — and `assistantMessageId` is required for
 * completed / failed while cancelled leaves the key out entirely (the receiver
 * rejects both a null and a present assistantMessageId on cancelled).
 */
export const buildImCallbackBody = (event: ImCallbackEvent): string => {
  if (event.status !== 'cancelled' && !event.assistantMessageId) {
    throw new Error('assistantMessageId is required for completed / failed events');
  }

  const fields: [string, string | undefined][] = [
    ['eventId', event.eventId],
    ['occurredAt', event.occurredAt],
    ['status', event.status],
    ['externalUserId', event.externalUserId],
    ['agentId', event.agentId],
    ['topicId', event.topicId],
    ['operationId', event.operationId],
    ['clientMessageId', event.clientMessageId],
    ['userMessageId', event.userMessageId],
  ];
  if (event.status !== 'cancelled') fields.push(['assistantMessageId', event.assistantMessageId]);

  const pairs = fields.map(([key, value]) => {
    // A null / missing value is an omitted field, never `null` on the wire.
    if (typeof value !== 'string') throw new Error(`Callback field ${key} must be a string`);

    return `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  });
  const body = `{${pairs.join(',')}}`;

  if (Buffer.byteLength(body, 'utf8') > IM_CALLBACK_MAX_BODY_BYTES) {
    throw new Error('Callback event body exceeds 16 KiB');
  }

  return body;
};

/**
 * `v1=` + lowercase hex HMAC-SHA256, keyed with the raw secret bytes, over
 * `v1\n<keyId>\n<timestamp>\n` concatenated with the body bytes.
 */
export const signImCallback = (params: {
  body: string;
  keyId: string;
  secret: string;
  timestamp: number;
}): string => {
  const secretBytes = Buffer.from(params.secret, 'base64url');
  const mac = createHmac('sha256', secretBytes)
    .update(Buffer.from(`v1\n${params.keyId}\n${params.timestamp}\n`, 'utf8'))
    .update(Buffer.from(params.body, 'utf8'))
    .digest('hex');

  return `v1=${mac}`;
};

export const isImCallbackSignature = (value: string) => SIGNATURE.test(value);

/** The five fixed headers every delivery (first try, retry) carries. */
export const imCallbackHeaders = (params: {
  body: string;
  keyId: string;
  secret: string;
  timestamp: number;
}): Record<string, string> => ({
  'Content-Type': IM_CALLBACK_CONTENT_TYPE,
  'VERSION': IM_CALLBACK_VERSION,
  'X-Hub-Key-Id': params.keyId,
  'X-Hub-Signature': signImCallback(params),
  'X-Hub-Timestamp': String(params.timestamp),
});

/** What a delivery attempt means for the outbox row. */
export type ImCallbackDeliveryOutcome =
  | { duplicate: boolean; durationMs: number; httpStatus: 200; kind: 'delivered' }
  | {
      durationMs: number;
      errorCode: string;
      httpStatus: number | null;
      kind: 'retry';
      /** `Retry-After` of a 429, in milliseconds — the wait is at least this long. */
      retryAfterMs?: number;
    }
  | { durationMs: number; errorCode: string; httpStatus: number; kind: 'stop' };

/** Parse a response body without throwing: an empty or malformed body is `undefined`. */
export const parseImCallbackJson = (text: string): unknown => {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The receiver's error code. The callback endpoint answers `{"code":"invalid_signature","requestId":…}`;
 * the IM gateway in front of it answers its own envelope `{"code":1,"bizCode":"TH-TIDP-…"}`.
 */
const readErrorCode = (body: unknown): string | null => {
  if (!body || typeof body !== 'object') return null;
  const { bizCode, code } = body as { bizCode?: unknown; code?: unknown };
  if (typeof code === 'string' && code) return code;
  if (typeof bizCode === 'string' && bizCode) return bizCode;
  if (typeof code === 'number') return String(code);

  return null;
};

/** `Retry-After` in ms: delta-seconds or an HTTP-date; undefined when absent or unusable. */
const readRetryAfterMs = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const at = Date.parse(value);
  if (Number.isNaN(at)) return undefined;

  return Math.max(0, at - Date.now());
};

/**
 * Classify one HTTP answer.
 *
 * - HTTP 200 whose ack is `{code:'ok', eventId: <ours>, duplicate: boolean}` → delivered.
 * - 408, 429, 5xx, any other 2xx without that ack → retry.
 * - Every other 3xx / 4xx → stop (and log): retrying a rejected request would
 *   never succeed (bad signature, unknown key, wrong scope, payload too large…).
 */
export const classifyImCallbackResponse = (params: {
  body: unknown;
  durationMs: number;
  eventId: string;
  retryAfter?: string | null;
  status: number;
}): ImCallbackDeliveryOutcome => {
  const { body, durationMs, eventId, retryAfter, status } = params;

  if (status === 200) {
    const ack = body as { code?: unknown; duplicate?: unknown; eventId?: unknown } | undefined;
    if (ack && ack.code === 'ok' && ack.eventId === eventId && typeof ack.duplicate === 'boolean') {
      return { duplicate: ack.duplicate, durationMs, httpStatus: 200, kind: 'delivered' };
    }

    return { durationMs, errorCode: 'invalid_ack', httpStatus: 200, kind: 'retry' };
  }

  if (status === 408 || status === 429 || status >= 500) {
    const retryAfterMs = status === 429 ? readRetryAfterMs(retryAfter ?? null) : undefined;

    return {
      durationMs,
      errorCode: readErrorCode(body) ?? `http_${status}`,
      httpStatus: status,
      kind: 'retry',
      ...(retryAfterMs !== undefined && { retryAfterMs }),
    };
  }

  if (status >= 300 && status < 500) {
    return {
      durationMs,
      errorCode: readErrorCode(body) ?? `http_${status}`,
      httpStatus: status,
      kind: 'stop',
    };
  }

  // Anything else (a 1xx, a 2xx that is not 200) is not an ack the protocol defines.
  return { durationMs, errorCode: 'invalid_ack', httpStatus: status, kind: 'retry' };
};

/** A thrown fetch (network failure, timeout, refused redirect) is always retryable. */
export const classifyImCallbackError = (
  error: unknown,
  durationMs: number,
): ImCallbackDeliveryOutcome => {
  const name = (error as { name?: string } | null)?.name;
  const errorCode = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error';

  return { durationMs, errorCode, httpStatus: null, kind: 'retry' };
};

export interface ImCallbackRetryPlan {
  /** Deliveries now attempted, this failed one included. */
  attempts: number;
  /** True when the retry budget is spent: the event stays kept, nothing more is sent. */
  exhausted: boolean;
  nextAttemptAt: Date | null;
}

/**
 * Where a failed delivery leaves the row: the wait before the next retry, or
 * exhausted once the 8 retries are used. The wait is never shorter than a
 * `Retry-After` the receiver asked for.
 */
export const planImCallbackRetry = (params: {
  attempts: number;
  now: Date;
  retryAfterMs?: number;
}): ImCallbackRetryPlan => {
  const attempts = params.attempts + 1;
  if (attempts > IM_CALLBACK_MAX_RETRIES) return { attempts, exhausted: true, nextAttemptAt: null };

  const backoff = IM_CALLBACK_BACKOFF_MS[attempts - 1] ?? IM_CALLBACK_BACKOFF_MS.at(-1)!;
  const wait = Math.max(backoff, params.retryAfterMs ?? 0);

  return {
    attempts,
    exhausted: false,
    nextAttemptAt: new Date(params.now.getTime() + wait),
  };
};
