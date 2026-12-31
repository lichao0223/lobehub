// @vitest-environment node
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

import { getTestDB } from '@lobechat/database/test-utils';
import type { AgentOperationStatus } from '@lobechat/types';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NewImCallbackOutboxItem } from '@/database/schemas';
import {
  adminConsoleSettings,
  agentOperations,
  imCallbackOutbox,
  messages,
  topics,
  users,
} from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { signImCallback } from './protocol';
import { runImCallbackTick, startImCallbackWorker } from './worker';

/**
 * The callback outbox worker, end to end: the real PGlite schema (9008
 * migration), the real `resolveImCallbackConfig` read and a loopback HTTP
 * receiver that verifies the signature of every POST it gets.
 */

const db: LobeChatDatabase = await getTestDB();

const KEY_ID = 'demo-k1';
/** Operator config form: base64url of 32 raw bytes. */
const SECRET = Buffer.alloc(32, 7).toString('base64url');
const T0 = new Date('2026-12-31T08:00:00.000Z');

type Recorded = {
  body: string;
  headers: IncomingHttpHeaders;
  method?: string;
  url?: string;
};

let server: Server;
let callbackUrl: string;
let requests: Recorded[] = [];
let respond: (request: Recorded, res: ServerResponse) => void;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const json = (
  res: ServerResponse,
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(payload));
};

const ack = (res: ServerResponse, body: string, duplicate = false) => {
  json(res, 200, { code: 'ok', duplicate, eventId: JSON.parse(body).eventId });
};

const setCallbackConfig = async () => {
  const config = { imGateway: { callback: { keyId: KEY_ID, secret: SECRET, url: callbackUrl } } };
  await db
    .insert(adminConsoleSettings)
    .values({ config, id: 'singleton', updatedBy: 'test' })
    .onConflictDoUpdate({
      set: { config, updatedBy: 'test' },
      target: adminConsoleSettings.id,
    });
};

const readRow = async (eventId: string) => {
  const [row] = await db
    .select()
    .from(imCallbackOutbox)
    .where(eq(imCallbackOutbox.eventId, eventId));

  return row;
};

let seq = 0;

/** One run: user + topic + both messages + terminal operation + awaiting outbox row. */
const seedRun = async (
  options: {
    assistant?: { content?: string | null; error?: unknown } | null;
    outbox?: Partial<NewImCallbackOutboxItem>;
    operationCompletedAt?: Date | null;
    operationStatus?: AgentOperationStatus;
  } = {},
) => {
  seq += 1;
  const tag = `t${seq}`;
  const userId = `cb-user-${tag}`;
  const topicId = `tpc_cb_${tag}`;
  const userMessageId = `msg_cbuser_${tag}`;
  const assistantMessageId = `msg_cbreply_${tag}`;
  const operationId = `op_cb_${tag}_agt_cb_tpc_cb_abcd1234`;
  const eventId = `evt_cb_${tag}`;
  const assistant =
    options.assistant === undefined ? { content: 'Hello back', error: null } : options.assistant;

  await db.insert(users).values({ id: userId });
  await db.insert(topics).values({ id: topicId, userId });
  await db.insert(messages).values({
    content: 'hello',
    id: userMessageId,
    role: 'user',
    topicId,
    userId,
  });
  if (assistant !== null) {
    await db.insert(messages).values({
      content: assistant.content ?? '',
      error: assistant.error ?? null,
      id: assistantMessageId,
      parentId: userMessageId,
      role: 'assistant',
      topicId,
      userId,
    });
  }
  await db.insert(agentOperations).values({
    completedAt: options.operationCompletedAt === undefined ? T0 : options.operationCompletedAt,
    id: operationId,
    status: options.operationStatus ?? 'done',
    topicId,
    userId,
  });
  await db.insert(imCallbackOutbox).values({
    agentId: 'agt_cb_demo',
    assistantMessageId,
    clientMessageId: 'msg_client_001',
    eventId,
    externalUserId: '100086',
    operationId,
    topicId,
    userId,
    userMessageId,
    ...options.outbox,
  });

  return { assistantMessageId, eventId, operationId, topicId, userId, userMessageId };
};

const tickAt = (at: Date, fetchImpl?: typeof fetch) =>
  runImCallbackTick(db, { fetchImpl, now: () => at });

/** The signature each recorded request carries checks out against the bytes it sent. */
const expectValidSignature = (recorded: Recorded) => {
  const timestamp = Number(recorded.headers['x-hub-timestamp']);

  expect(recorded.headers['x-hub-signature']).toBe(
    signImCallback({ body: recorded.body, keyId: KEY_ID, secret: SECRET, timestamp }),
  );

  return timestamp;
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const recorded: Recorded = {
        body: Buffer.concat(chunks).toString('utf8'),
        headers: req.headers,
        method: req.method,
        url: req.url,
      };
      requests.push(recorded);
      respond(recorded, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  callbackUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/im/v2/hub/callback`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const cleanup = async () => {
  await db.delete(imCallbackOutbox);
  await db.delete(messages);
  await db.delete(agentOperations);
  await db.delete(topics);
  await db.delete(users);
  await db.delete(adminConsoleSettings);
};

beforeEach(async () => {
  await cleanup();
  requests = [];
  respond = (request, res) => ack(res, request.body);
});

afterEach(cleanup);

describe('resolve awaiting rows', () => {
  it('promotes a completed run once its reply is readable, signs and delivers it', async () => {
    const seed = await seedRun({ operationStatus: 'done' });
    await setCallbackConfig();

    let init: RequestInit | undefined;
    const fetchSpy: typeof fetch = (input, requestInit) => {
      init = requestInit;
      return fetch(input, requestInit);
    };

    await tickAt(T0, fetchSpy);

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/im/v2/hub/callback');
    expect(request.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(request.headers['version']).toBe('1.0.0');
    expect(request.headers['x-hub-key-id']).toBe(KEY_ID);
    expect(expectValidSignature(request)).toBe(Math.floor(T0.getTime() / 1000));

    // The request the worker made: POST, no redirects, a timeout signal.
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    // Fixed field order, no nulls, assistantMessageId last.
    expect(Object.keys(JSON.parse(request.body))).toEqual([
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
    expect(JSON.parse(request.body)).toEqual({
      agentId: 'agt_cb_demo',
      assistantMessageId: seed.assistantMessageId,
      clientMessageId: 'msg_client_001',
      eventId: seed.eventId,
      externalUserId: '100086',
      occurredAt: T0.toISOString(),
      operationId: seed.operationId,
      status: 'completed',
      topicId: seed.topicId,
      userMessageId: seed.userMessageId,
    });

    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({
      assistantMessageId: seed.assistantMessageId,
      attempts: 1,
      body: request.body,
      eventStatus: 'completed',
      lastDuplicate: false,
      lastErrorCode: null,
      lastHttpStatus: 200,
      state: 'delivered',
    });
    expect(row.occurredAt).toEqual(T0);
    expect(row.deliveredAt).toEqual(T0);
    expect(row.lastAttemptAt).toEqual(T0);
    expect(row.lastDurationMs).toBeGreaterThanOrEqual(0);
    expect(row.nextAttemptAt).toBeNull();
  });

  it('accepts duplicate=true on a 200 ack as delivered', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    respond = (request, res) => ack(res, request.body, true);

    await tickAt(T0);

    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({ lastDuplicate: true, state: 'delivered' });
  });

  it('leaves the row awaiting while the operation is still in flight', async () => {
    const seed = await seedRun({ operationStatus: 'running' });
    await setCallbackConfig();

    await tickAt(T0);

    expect(requests).toHaveLength(0);
    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({ attempts: 0, body: null, state: 'awaiting' });
  });

  it('waits until the completed reply is readable (placeholder dot-dot-dot)', async () => {
    const seed = await seedRun({
      assistant: { content: '...', error: null },
      operationStatus: 'done',
    });
    await setCallbackConfig();

    await tickAt(T0);
    expect(requests).toHaveLength(0);
    expect((await readRow(seed.eventId)).state).toBe('awaiting');

    await db
      .update(messages)
      .set({ content: 'The final answer' })
      .where(eq(messages.id, seed.assistantMessageId));

    await tickAt(T0);
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0].body).status).toBe('completed');
    expect((await readRow(seed.eventId)).state).toBe('delivered');
  });

  it('reports failed only once the error reply is committed (error non-empty)', async () => {
    const seed = await seedRun({
      assistant: { content: '', error: null },
      operationStatus: 'error',
    });
    await setCallbackConfig();

    await tickAt(T0);
    expect(requests).toHaveLength(0);
    expect((await readRow(seed.eventId)).state).toBe('awaiting');

    await db
      .update(messages)
      .set({ error: { message: 'The model failed', type: 'ServerAgentRuntimeError' } })
      .where(eq(messages.id, seed.assistantMessageId));

    await tickAt(T0);
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0].body)).toMatchObject({
      assistantMessageId: seed.assistantMessageId,
      status: 'failed',
    });
    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({ eventStatus: 'failed', state: 'delivered' });
  });

  it('reports an abandoned run as failed', async () => {
    await seedRun({
      assistant: { content: '', error: { message: 'abandoned' } },
      operationStatus: 'abandoned',
    });
    await setCallbackConfig();

    await tickAt(T0);

    expect(JSON.parse(requests[0].body).status).toBe('failed');
  });

  it('reports an interrupted run as cancelled and omits assistantMessageId', async () => {
    const seed = await seedRun({
      assistant: { content: '...', error: null },
      operationStatus: 'interrupted',
    });
    await setCallbackConfig();

    await tickAt(T0);

    expect(requests).toHaveLength(1);
    const body = requests[0].body;
    expect(body).not.toContain('assistantMessageId');
    expect(JSON.parse(body)).toEqual({
      agentId: 'agt_cb_demo',
      clientMessageId: 'msg_client_001',
      eventId: seed.eventId,
      externalUserId: '100086',
      occurredAt: T0.toISOString(),
      operationId: seed.operationId,
      status: 'cancelled',
      topicId: seed.topicId,
      userMessageId: seed.userMessageId,
    });
    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({
      assistantMessageId: null,
      eventStatus: 'cancelled',
      state: 'delivered',
    });
  });

  it('finds the assistant row through the user message when no id was recorded', async () => {
    const seed = await seedRun({ outbox: { assistantMessageId: null } });

    await setCallbackConfig();
    await tickAt(T0);

    expect(JSON.parse(requests[0].body).assistantMessageId).toBe(seed.assistantMessageId);
  });

  it('waits for the configured callback target before delivering', async () => {
    const seed = await seedRun({ operationStatus: 'done' });

    await tickAt(T0);
    // Resolved into a stored body, but nothing was sent: no config yet.
    expect(requests).toHaveLength(0);
    expect(await readRow(seed.eventId)).toMatchObject({
      attempts: 0,
      state: 'pending',
    });

    await setCallbackConfig();
    await tickAt(T0);

    expect(requests).toHaveLength(1);
    expect((await readRow(seed.eventId)).state).toBe('delivered');
  });
});

describe('delivery outcomes', () => {
  it('retries a 503 with the 5s backoff, re-signing the same body bytes only', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    let attempt = 0;
    respond = (request, res) => {
      attempt += 1;
      if (attempt === 1) return json(res, 503, { code: 'task_pending', requestId: 'req_1' });
      ack(res, request.body);
    };

    await tickAt(T0);

    expect(requests).toHaveLength(1);
    const failed = await readRow(seed.eventId);
    expect(failed).toMatchObject({
      attempts: 1,
      lastErrorCode: 'task_pending',
      lastHttpStatus: 503,
      state: 'pending',
    });
    expect(failed.nextAttemptAt).toEqual(new Date(T0.getTime() + 5000));

    // Not due yet: nothing is sent.
    await tickAt(new Date(T0.getTime() + 4000));
    expect(requests).toHaveLength(1);

    const retryAt = new Date(T0.getTime() + 5000);
    await tickAt(retryAt);

    expect(requests).toHaveLength(2);
    const [first, second] = requests;
    // Same bytes, fresh timestamp, fresh signature.
    expect(second.body).toBe(first.body);
    expect(second.headers['x-hub-timestamp']).toBe(String(Math.floor(retryAt.getTime() / 1000)));
    expect(second.headers['x-hub-timestamp']).not.toBe(first.headers['x-hub-timestamp']);
    expect(expectValidSignature(second)).toBe(Math.floor(retryAt.getTime() / 1000));
    expect(second.headers['x-hub-signature']).not.toBe(first.headers['x-hub-signature']);

    const delivered = await readRow(seed.eventId);
    expect(delivered).toMatchObject({
      attempts: 2,
      lastDuplicate: false,
      lastErrorCode: null,
      lastHttpStatus: 200,
      state: 'delivered',
    });
    expect(delivered.body).toBe(first.body);
  });

  it('honours a 429 Retry-After as the minimum wait', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    let attempt = 0;
    respond = (request, res) => {
      attempt += 1;
      if (attempt === 1) {
        return json(res, 429, { code: 'rate_limited' }, { 'Retry-After': '120' });
      }
      ack(res, request.body);
    };

    await tickAt(T0);

    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({
      attempts: 1,
      lastErrorCode: 'rate_limited',
      lastHttpStatus: 429,
      state: 'pending',
    });
    expect(row.nextAttemptAt).toEqual(new Date(T0.getTime() + 120_000));

    await tickAt(new Date(T0.getTime() + 60_000));
    expect(requests).toHaveLength(1);

    await tickAt(new Date(T0.getTime() + 120_000));
    expect(requests).toHaveLength(2);
    expect((await readRow(seed.eventId)).state).toBe('delivered');
  });

  it('stops on a 4xx the receiver rejected and never tries again', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    respond = (_request, res) => json(res, 400, { code: 'invalid_request', requestId: 'req_2' });

    await tickAt(T0);

    const stopped = await readRow(seed.eventId);
    expect(stopped).toMatchObject({
      attempts: 1,
      lastErrorCode: 'invalid_request',
      lastHttpStatus: 400,
      state: 'stopped',
    });
    expect(stopped.nextAttemptAt).toBeNull();
    expect(stopped.body).toBeTruthy();

    await tickAt(new Date(T0.getTime() + 24 * 3600_000));
    expect(requests).toHaveLength(1);
  });

  it('treats a 200 without the agreed ack as retryable', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    respond = (_request, res) =>
      json(res, 200, { code: 'ok', eventId: 'evt_somebody_else', duplicate: false });

    await tickAt(T0);

    expect(await readRow(seed.eventId)).toMatchObject({
      attempts: 1,
      lastErrorCode: 'invalid_ack',
      lastHttpStatus: 200,
      state: 'pending',
    });
  });

  it('treats a thrown fetch as a retry (network error) and keeps the body', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    const failingFetch: typeof fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });

    await tickAt(T0, failingFetch);

    const row = await readRow(seed.eventId);
    expect(row).toMatchObject({
      attempts: 1,
      lastErrorCode: 'network_error',
      lastHttpStatus: null,
      state: 'pending',
    });
    expect(row.nextAttemptAt).toEqual(new Date(T0.getTime() + 5000));
    expect(row.body).toContain(seed.eventId);
  });

  it('refuses to follow a redirect: a 302 fails to retry, not an ack', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    respond = (_request, res) => {
      res.writeHead(302, { Location: callbackUrl });
      res.end();
    };

    await tickAt(T0);

    expect(requests).toHaveLength(1);
    expect(await readRow(seed.eventId)).toMatchObject({
      lastErrorCode: 'network_error',
      lastHttpStatus: null,
      state: 'pending',
    });
  });

  it('walks the whole backoff ladder and exhausts after 8 retries, keeping the event', async () => {
    const seed = await seedRun();
    await setCallbackConfig();
    respond = (_request, res) => json(res, 503, { code: 'task_pending' });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const waits = [
        0, 5000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000,
      ];
      let at = T0.getTime();

      for (const wait of waits) {
        at += wait;
        await tickAt(new Date(at));
      }

      // The first attempt plus 8 retries.
      expect(requests).toHaveLength(9);
      const exhausted = await readRow(seed.eventId);
      expect(exhausted).toMatchObject({
        attempts: 9,
        lastErrorCode: 'task_pending',
        lastHttpStatus: 503,
        state: 'exhausted',
      });
      expect(exhausted.nextAttemptAt).toBeNull();
      // Kept for a manual replay after the outage is fixed.
      expect(exhausted.body).toBe(requests[0].body);
      expect(exhausted.eventStatus).toBe('completed');

      // Nothing more is ever sent.
      await tickAt(new Date(at + 24 * 3600_000));
      expect(requests).toHaveLength(9);
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('startImCallbackWorker', () => {
  it('polls on an unref timer and never runs two ticks at once (single flight)', async () => {
    const seeds = [];
    for (let i = 0; i < 3; i += 1) seeds.push(await seedRun());
    await setCallbackConfig();

    let active = 0;
    let calls = 0;
    let peak = 0;
    const slowFetch: typeof fetch = async (_input, init) => {
      calls += 1;
      active += 1;
      peak = Math.max(peak, active);
      await sleep(20);
      active -= 1;
      const body = JSON.parse(String(init?.body));

      return new Response(JSON.stringify({ code: 'ok', duplicate: false, eventId: body.eventId }), {
        headers: { 'Content-Type': 'application/json' },
        status: 200,
      });
    };

    const stop = startImCallbackWorker(db, { fetchImpl: slowFetch, intervalMs: 5 });

    const deadline = Date.now() + 10_000;
    for (;;) {
      const rows = await db
        .select({ state: imCallbackOutbox.state })
        .from(imCallbackOutbox)
        .where(
          inArray(
            imCallbackOutbox.eventId,
            seeds.map((seed) => seed.eventId),
          ),
        );
      if (rows.length === 3 && rows.every((row) => row.state === 'delivered')) break;
      if (Date.now() > deadline) throw new Error('worker did not deliver the seeded events');
      await sleep(15);
    }
    stop();

    expect(calls).toBe(3);
    expect(peak).toBe(1);
    const delivered = await db
      .select({ state: imCallbackOutbox.state })
      .from(imCallbackOutbox)
      .where(
        and(
          eq(imCallbackOutbox.state, 'delivered'),
          inArray(
            imCallbackOutbox.eventId,
            seeds.map((seed) => seed.eventId),
          ),
        ),
      );
    expect(delivered).toHaveLength(3);
  });
});
