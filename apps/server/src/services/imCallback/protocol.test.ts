// @vitest-environment node
import { createHmac } from 'node:crypto';

import { IM_CALLBACK_BACKOFF_MS, IM_CALLBACK_VERSION } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import {
  buildImCallbackBody,
  classifyImCallbackError,
  classifyImCallbackResponse,
  IM_CALLBACK_CONTENT_TYPE,
  IM_CALLBACK_MAX_BODY_BYTES,
  imCallbackHeaders,
  parseImCallbackJson,
  planImCallbackRetry,
  signImCallback,
} from './protocol';

/**
 * The protocol's fixed vector (CLOUD-IM-HUB-CALLBACK §4): body bytes, key id
 * `demo-k1`, timestamp 1798704001 and the ASCII bytes
 * `0123456789abcdef0123456789abcdef` as the raw secret.
 */
const VECTOR_BODY =
  '{"eventId":"evt_demo_001","occurredAt":"2026-12-31T08:00:00.000Z","status":"completed","externalUserId":"100086","agentId":"agt_demo_01","topicId":"tpc_demo_01","operationId":"op_demo_001","clientMessageId":"msg_client_001","userMessageId":"msg_user_001","assistantMessageId":"msg_reply_001"}';
const VECTOR_KEY_ID = 'demo-k1';
const VECTOR_TIMESTAMP = 1_798_704_001;
/** The vector's secret as the operator config stores it: base64url of the raw bytes. */
const VECTOR_SECRET = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8').toString('base64url');
const VECTOR_SIGNATURE = 'v1=11eb5a383d644bb542941de8d10c053496170a54a918f0fb08a2ddaaa7ffbd1b';

const EVENT = {
  agentId: 'agt_demo_01',
  assistantMessageId: 'msg_reply_001',
  clientMessageId: 'msg_client_001',
  eventId: 'evt_demo_001',
  externalUserId: '100086',
  occurredAt: '2026-12-31T08:00:00.000Z',
  operationId: 'op_demo_001',
  status: 'completed' as const,
  topicId: 'tpc_demo_01',
  userMessageId: 'msg_user_001',
};

describe('signImCallback', () => {
  it('reproduces the protocol fixed test vector', () => {
    expect(
      signImCallback({
        body: VECTOR_BODY,
        keyId: VECTOR_KEY_ID,
        secret: VECTOR_SECRET,
        timestamp: VECTOR_TIMESTAMP,
      }),
    ).toBe(VECTOR_SIGNATURE);
  });

  it('signs prefix + raw body bytes with the base64url-decoded secret', () => {
    const expected =
      'v1=' +
      createHmac('sha256', Buffer.from(VECTOR_SECRET, 'base64url'))
        .update(`v1\n${VECTOR_KEY_ID}\n${VECTOR_TIMESTAMP}\n`, 'utf8')
        .update(Buffer.from(VECTOR_BODY, 'utf8'))
        .digest('hex');

    expect(
      signImCallback({
        body: VECTOR_BODY,
        keyId: VECTOR_KEY_ID,
        secret: VECTOR_SECRET,
        timestamp: VECTOR_TIMESTAMP,
      }),
    ).toBe(expected);
  });

  it('changes with the timestamp only — the body bytes are untouched', () => {
    const first = signImCallback({
      body: VECTOR_BODY,
      keyId: VECTOR_KEY_ID,
      secret: VECTOR_SECRET,
      timestamp: VECTOR_TIMESTAMP,
    });
    const next = signImCallback({
      body: VECTOR_BODY,
      keyId: VECTOR_KEY_ID,
      secret: VECTOR_SECRET,
      timestamp: VECTOR_TIMESTAMP + 1,
    });

    expect(next).not.toBe(first);
    expect(next).toMatch(/^v1=[0-9a-f]{64}$/);
  });
});

describe('buildImCallbackBody', () => {
  it('serializes the fields in the protocol order, byte-for-byte', () => {
    expect(buildImCallbackBody(EVENT)).toBe(VECTOR_BODY);
  });

  it('omits assistantMessageId for cancelled (never null)', () => {
    const body = buildImCallbackBody({
      ...EVENT,
      assistantMessageId: undefined,
      status: 'cancelled',
    });
    const parsed = JSON.parse(body);

    expect(body).not.toContain('assistantMessageId');
    expect(body).not.toContain('null');
    expect(parsed).toEqual({
      agentId: 'agt_demo_01',
      clientMessageId: 'msg_client_001',
      eventId: 'evt_demo_001',
      externalUserId: '100086',
      occurredAt: '2026-12-31T08:00:00.000Z',
      operationId: 'op_demo_001',
      status: 'cancelled',
      topicId: 'tpc_demo_01',
      userMessageId: 'msg_user_001',
    });
    expect(Object.keys(parsed)).toEqual([
      'eventId',
      'occurredAt',
      'status',
      'externalUserId',
      'agentId',
      'topicId',
      'operationId',
      'clientMessageId',
      'userMessageId',
    ]);
  });

  it('keeps the fixed key order for completed and failed', () => {
    for (const status of ['completed', 'failed'] as const) {
      const parsed = JSON.parse(buildImCallbackBody({ ...EVENT, status }));

      expect(Object.keys(parsed)).toEqual([
        'eventId',
        'occurredAt',
        'status',
        'externalUserId',
        'agentId',
        'topicId',
        'operationId',
        'clientMessageId',
        'userMessageId',
        'assistantMessageId',
      ]);
      expect(Object.values(parsed).every((value) => typeof value === 'string')).toBe(true);
    }
  });

  it('requires assistantMessageId for completed / failed', () => {
    for (const status of ['completed', 'failed'] as const) {
      expect(() =>
        buildImCallbackBody({ ...EVENT, assistantMessageId: undefined, status }),
      ).toThrow(/assistantMessageId/);
    }
  });

  it('drops unknown fields instead of forwarding them', () => {
    const body = buildImCallbackBody({
      ...EVENT,
      content: 'the reply text must never leave the hub',
    } as never);

    expect(body).not.toContain('reply text');
    expect(JSON.parse(body)).toEqual(JSON.parse(VECTOR_BODY));
  });

  it('refuses a null field instead of writing null into the body', () => {
    expect(() => buildImCallbackBody({ ...EVENT, topicId: null } as never)).toThrow(
      /must be a string/,
    );
  });

  it('refuses a body over 16 KiB', () => {
    expect(() =>
      buildImCallbackBody({ ...EVENT, assistantMessageId: 'msg_'.padEnd(16 * 1024 + 1, 'a') }),
    ).toThrow(/16 KiB/);
    expect(IM_CALLBACK_MAX_BODY_BYTES).toBe(16 * 1024);
  });
});

describe('imCallbackHeaders', () => {
  it('sends exactly the five fixed headers', () => {
    const headers = imCallbackHeaders({
      body: VECTOR_BODY,
      keyId: VECTOR_KEY_ID,
      secret: VECTOR_SECRET,
      timestamp: VECTOR_TIMESTAMP,
    });

    expect(headers).toEqual({
      'Content-Type': IM_CALLBACK_CONTENT_TYPE,
      'VERSION': IM_CALLBACK_VERSION,
      'X-Hub-Key-Id': VECTOR_KEY_ID,
      'X-Hub-Signature': VECTOR_SIGNATURE,
      'X-Hub-Timestamp': String(VECTOR_TIMESTAMP),
    });
    expect(Object.keys(headers)).toHaveLength(5);
    expect(headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(headers.VERSION).toBe('1.0.0');
  });
});

describe('classifyImCallbackResponse', () => {
  const ack = (overrides: Record<string, unknown> = {}) => ({
    code: 'ok',
    duplicate: false,
    eventId: 'evt_demo_001',
    ...overrides,
  });
  const classify = (status: number, body: unknown, retryAfter?: string | null) =>
    classifyImCallbackResponse({
      body,
      durationMs: 12,
      eventId: 'evt_demo_001',
      retryAfter,
      status,
    });

  it('accepts HTTP 200 + code ok + same eventId + boolean duplicate', () => {
    expect(classify(200, ack())).toEqual({
      duplicate: false,
      durationMs: 12,
      httpStatus: 200,
      kind: 'delivered',
    });
    expect(classify(200, ack({ duplicate: true }))).toMatchObject({
      duplicate: true,
      kind: 'delivered',
    });
  });

  it.each([
    ['a different eventId', ack({ eventId: 'evt_other' })],
    ['code not ok', ack({ code: 'fine' })],
    ['duplicate not boolean', ack({ duplicate: 'false' })],
    ['missing duplicate', { code: 'ok', eventId: 'evt_demo_001' }],
    ['no body', undefined],
    ['malformed body', 'ok'],
  ])('retries a 200 whose ack is not the agreed one (%s)', (_label, body) => {
    expect(classify(200, body)).toMatchObject({
      errorCode: 'invalid_ack',
      httpStatus: 200,
      kind: 'retry',
    });
  });

  it('retries 408, 429 and 5xx', () => {
    expect(classify(408, undefined)).toMatchObject({
      errorCode: 'http_408',
      httpStatus: 408,
      kind: 'retry',
    });
    expect(classify(429, { code: 'rate_limited' })).toMatchObject({
      errorCode: 'rate_limited',
      httpStatus: 429,
      kind: 'retry',
    });
    expect(classify(503, { code: 'task_pending', requestId: 'req_1' })).toMatchObject({
      errorCode: 'task_pending',
      httpStatus: 503,
      kind: 'retry',
    });
    expect(classify(500, undefined)).toMatchObject({ errorCode: 'http_500', kind: 'retry' });
    expect(classify(502, 'gateway error')).toMatchObject({
      errorCode: 'http_502',
      kind: 'retry',
    });
  });

  it('reads a 429 Retry-After in seconds or as an HTTP date', () => {
    expect(classify(429, { code: 'rate_limited' }, '120')).toMatchObject({
      kind: 'retry',
      retryAfterMs: 120_000,
    });

    const at = new Date(Date.now() + 30_000).toUTCString();
    const outcome = classify(429, { code: 'rate_limited' }, at);
    expect(outcome.kind).toBe('retry');
    if (outcome.kind === 'retry') expect(outcome.retryAfterMs).toBeGreaterThan(0);
  });

  it('retries any other 2xx without the agreed ack', () => {
    expect(classify(201, ack())).toMatchObject({ errorCode: 'invalid_ack', kind: 'retry' });
    expect(classify(204, undefined)).toMatchObject({ errorCode: 'invalid_ack', kind: 'retry' });
  });

  it.each([
    [400, { code: 'invalid_request' }, 'invalid_request'],
    [401, { code: 'invalid_signature' }, 'invalid_signature'],
    [403, { code: 'scope_mismatch' }, 'scope_mismatch'],
    [404, { code: 'not_found' }, 'not_found'],
    [409, { code: 'event_conflict' }, 'event_conflict'],
    [413, { code: 'payload_too_large' }, 'payload_too_large'],
    [415, { code: 'unsupported_media_type' }, 'unsupported_media_type'],
    [302, undefined, 'http_302'],
  ])('stops on %i (%s)', (status, body, errorCode) => {
    expect(classify(status as number, body)).toEqual({
      durationMs: 12,
      errorCode,
      httpStatus: status,
      kind: 'stop',
    });
  });

  it('reads a gateway envelope bizCode when the callback endpoint did not answer', () => {
    expect(classify(403, { bizCode: 'TH-TIDP-403', code: 1 })).toMatchObject({
      errorCode: 'TH-TIDP-403',
      kind: 'stop',
    });
  });
});

describe('classifyImCallbackError', () => {
  it('treats a network failure and a timeout as retryable', () => {
    expect(classifyImCallbackError(new TypeError('fetch failed'), 7)).toEqual({
      durationMs: 7,
      errorCode: 'network_error',
      httpStatus: null,
      kind: 'retry',
    });

    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    expect(classifyImCallbackError(timeout, 5000)).toEqual({
      durationMs: 5000,
      errorCode: 'timeout',
      httpStatus: null,
      kind: 'retry',
    });
  });
});

describe('planImCallbackRetry', () => {
  const now = new Date('2026-12-31T08:00:00.000Z');

  it('walks 5s → 30s → 2min → 10min → 30min → 2h → 6h → 12h', () => {
    const waits = [5, 30, 120, 600, 1800, 7200, 21_600, 43_200].map((s) => s * 1000);
    expect([...IM_CALLBACK_BACKOFF_MS]).toEqual(waits);

    waits.forEach((wait, attempts) => {
      const plan = planImCallbackRetry({ attempts, now });
      expect(plan).toEqual({
        attempts: attempts + 1,
        exhausted: false,
        nextAttemptAt: new Date(now.getTime() + wait),
      });
    });
  });

  it('exhausts after 8 retries (the 9th failure) and keeps the event', () => {
    expect(planImCallbackRetry({ attempts: 8, now })).toEqual({
      attempts: 9,
      exhausted: true,
      nextAttemptAt: null,
    });
  });

  it('waits at least as long as a Retry-After the receiver asked for', () => {
    expect(planImCallbackRetry({ attempts: 0, now, retryAfterMs: 120_000 })).toEqual({
      attempts: 1,
      exhausted: false,
      nextAttemptAt: new Date(now.getTime() + 120_000),
    });
    // Never shorter than the backoff either.
    expect(planImCallbackRetry({ attempts: 5, now, retryAfterMs: 1000 })).toEqual({
      attempts: 6,
      exhausted: false,
      nextAttemptAt: new Date(now.getTime() + 7_200_000),
    });
  });
});

describe('parseImCallbackJson', () => {
  it('returns undefined instead of throwing on an empty or malformed body', () => {
    expect(parseImCallbackJson('')).toBeUndefined();
    expect(parseImCallbackJson('<html>502</html>')).toBeUndefined();
    expect(parseImCallbackJson('{"code":"ok"}')).toEqual({ code: 'ok' });
  });
});
