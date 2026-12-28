// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YufengAdapter } from './adapter';
import { deriveYufengWebhookSecret } from './helpers';

const BOT_ID = 'b1';
const BOT_TOKEN = 'tok';
const SECRET = deriveYufengWebhookSecret(BOT_TOKEN, 'test-server-key');
const THREAD = `yufeng:${BOT_ID}:chat-1`;

const makeAdapter = () => {
  const adapter = new YufengAdapter({ botId: BOT_ID, botToken: BOT_TOKEN, secretToken: SECRET });
  const processMessage = vi.fn();
  const tasks: Promise<unknown>[] = [];
  adapter.initialize({
    getLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
    getUserName: () => 'Assistant',
    processMessage,
  } as any);
  const options = {
    waitUntil: (task: Promise<unknown>) => tasks.push(task),
  } as any;
  return { adapter, options, processMessage, tasks };
};

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request(`https://lobe.test/api/agent/webhooks/yufeng/${BOT_ID}`, {
    body,
    headers,
    method: 'POST',
  });

const signedEvent = (event: unknown, secret = SECRET) =>
  post(JSON.stringify(event), { 'X-Yufeng-Secret-Token': secret });

const messageEvent = (eventId: string, text: string) => ({
  data: {
    chat_id: 'chat-1',
    message_id: 'm-1',
    sender: { id: 'u-1', name: 'Alice' },
    sent_at: '2026-12-28T09:00:00Z',
    text,
  },
  event_id: eventId,
  occurred_at: '2026-12-28T09:00:00Z',
  type: 'message.created',
});

const callbackEvent = (eventId: string) => ({
  data: {
    callback_id: 'cb-1',
    chat_id: 'chat-1',
    message_id: 'm-1',
    payload: 'messenger:switch:telegram',
    sender: { id: 'u-1', name: 'Alice' },
  },
  event_id: eventId,
  occurred_at: '2026-12-28T09:00:00Z',
  type: 'callback.pressed',
});

const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.stubEnv('YUFENG_API_BASE_URL', 'https://yufeng-gw.test');
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('A1–A3 inbound webhook semantics', () => {
  it('rejects non-POST with 405', async () => {
    const { adapter } = makeAdapter();
    const res = await adapter.handleWebhook(new Request('https://x.test', { method: 'GET' }));
    expect(res.status).toBe(405);
  });

  it('rejects an oversized signed body with 400 invalid_json', async () => {
    const { adapter } = makeAdapter();
    const res = await adapter.handleWebhook(
      signedEvent({ event_id: 'e', fill: 'x'.repeat(256 * 1024 + 1) }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('invalid_json');
  });

  it('returns 401 for an unsigned oversized body without buffering it', async () => {
    const { adapter } = makeAdapter();
    const res = await adapter.handleWebhook(
      post(JSON.stringify({ event_id: 'e', fill: 'x'.repeat(256 * 1024 + 1) })),
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('unauthorized');
  });

  it('returns 401 without the secret header or with a wrong secret', async () => {
    const { adapter } = makeAdapter();
    const event = JSON.stringify(messageEvent('e-1', 'hi'));

    const noSecret = await adapter.handleWebhook(post(event));
    expect(noSecret.status).toBe(401);
    expect((await noSecret.json()).error.code).toBe('unauthorized');

    const wrongSecret = await adapter.handleWebhook(
      signedEvent(messageEvent('e-1', 'hi'), 'A'.repeat(43)),
    );
    expect(wrongSecret.status).toBe(401);
  });

  it('returns 400 invalid_json on a bad body', async () => {
    const { adapter } = makeAdapter();
    const res = await adapter.handleWebhook(post('not json', { 'X-Yufeng-Secret-Token': SECRET }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('invalid_json');
  });

  it('returns 400 missing_field when required fields are absent', async () => {
    const { adapter } = makeAdapter();

    const noEventId = await adapter.handleWebhook(
      signedEvent({ ...messageEvent('e-1', 'hi'), event_id: undefined }),
    );
    expect(noEventId.status).toBe(400);
    expect((await noEventId.json()).error.code).toBe('missing_field');

    const noText = await adapter.handleWebhook(
      signedEvent({
        ...messageEvent('e-1', 'hi'),
        data: { ...messageEvent('e-1', 'hi').data, text: undefined },
      }),
    );
    expect(noText.status).toBe(400);
    expect((await noText.json()).error.code).toBe('missing_field');

    const wrongType = await adapter.handleWebhook(
      signedEvent({
        ...messageEvent('e-1', 'hi'),
        data: { ...messageEvent('e-1', 'hi').data, text: 123 },
      }),
    );
    expect(wrongType.status).toBe(400);
    expect((await wrongType.json()).error.code).toBe('invalid_json');
  });

  it('accepts a valid message.created with 200 and dispatches it', async () => {
    const { adapter, options, processMessage, tasks } = makeAdapter();
    const event = messageEvent('e-1', '你好 bot');
    const res = await adapter.handleWebhook(signedEvent(event), options);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    await Promise.all(tasks);
    expect(processMessage).toHaveBeenCalledTimes(1);
    const message = processMessage.mock.calls[0][2];
    expect(message.text).toBe('你好 bot');
    expect(message.id).toBe(`${THREAD}#m-1`);
    expect(message.threadId).toBe(THREAD);
    expect(message.raw).toEqual(event);
  });

  it('parseMessage keeps the full event as raw and routes callback.pressed', async () => {
    const { adapter } = makeAdapter();
    const event = messageEvent('e-9', 'hello');
    const message = adapter.parseMessage(event as any);
    expect(message.raw).toEqual(event);
    expect(message.text).toBe('hello');
    expect(message.id).toBe(`${THREAD}#m-1`);

    const callback = callbackEvent('cb-e');
    const callbackMessage = adapter.parseMessage(callback as any);
    expect(callbackMessage.text).toBe('messenger:switch:telegram');
    expect(callbackMessage.id).toBe(`${THREAD}#cb:cb-1`);
    expect(callbackMessage.raw).toEqual(callback);
  });

  it('acknowledges a duplicate event_id with 200 and ignores it', async () => {
    const { adapter, options, processMessage, tasks } = makeAdapter();

    const first = await adapter.handleWebhook(signedEvent(messageEvent('e-dup', 'hi')), options);
    expect(first.status).toBe(200);
    await Promise.all(tasks);

    const retry = await adapter.handleWebhook(signedEvent(messageEvent('e-dup', 'hi')), options);
    expect(retry.status).toBe(200);
    await Promise.all(tasks);
    expect(processMessage).toHaveBeenCalledTimes(1);
  });

  it('dispatches callback.pressed as a payload-text message and answers B8', async () => {
    const { adapter, options, processMessage, tasks } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);

    const res = await adapter.handleWebhook(signedEvent(callbackEvent('cb-e')), options);
    expect(res.status).toBe(200);
    await Promise.all(tasks);

    const message = processMessage.mock.calls[0][2];
    expect(message.text).toBe('messenger:switch:telegram');
    expect(message.id).toBe(`${THREAD}#cb:cb-1`);
    expect(message.raw).toEqual(callbackEvent('cb-e'));

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/v1/callbacks/cb-1/answer'),
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

describe('B4/B5 outbound and degradation (B0.1)', () => {
  it('sends markdown as HTML and returns the new message id', async () => {
    const { adapter } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);
    fetchSpy.mockResolvedValueOnce(jsonRes(200, { message_id: 'm-out' }));

    const raw = await adapter.postMessage(THREAD, '**bold** and plain');
    expect(raw.id).toBe('m-out');

    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.markup).toBe('html');
    expect(body.text).toContain('<b>bold</b>');
  });

  it('retries B4 as plain text when markup is rejected', async () => {
    const { adapter } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);
    fetchSpy
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'text_invalid_markup', message: 'bad tags' } }),
      )
      .mockResolvedValueOnce(jsonRes(200, { message_id: 'm-plain' }));

    const raw = await adapter.postMessage(THREAD, '**bold**');
    expect(raw.id).toBe('m-plain');

    const [, retryInit] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit];
    const retryBody = JSON.parse(retryInit.body as string);
    expect(retryBody.text).not.toContain('<b>');
    expect(retryBody.text).toContain('bold');
  });

  it('treats not_modified as a silent success on B5', async () => {
    const { adapter } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);
    fetchSpy.mockResolvedValueOnce(
      jsonRes(400, { error: { code: 'not_modified', message: 'same content' } }),
    );

    const raw = await adapter.editMessage(THREAD, 'm-1', '**bold**');
    expect(raw.id).toBe('m-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to B4 create when B5 says message_not_found', async () => {
    const { adapter } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);
    fetchSpy
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'message_not_found', message: 'gone' } }),
      )
      .mockResolvedValueOnce(jsonRes(200, { message_id: 'm-new' }));

    const raw = await adapter.editMessage(THREAD, 'm-1', 'updated');
    expect(raw.id).toBe('m-new');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [createUrl] = fetchSpy.mock.calls[1] as unknown as [string];
    expect(createUrl).toContain('/v1/chats/chat-1/messages');
    expect(createUrl.endsWith('/messages')).toBe(true);
  });

  it('retries B5 with stripped markup on text_invalid_markup', async () => {
    const { adapter } = makeAdapter();
    const fetchSpy = vi.mocked(globalThis.fetch);
    fetchSpy
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'text_invalid_markup', message: 'bad tags' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const raw = await adapter.editMessage(THREAD, 'm-1', '**bold** text');
    expect(raw.id).toBe('m-1');

    const [, retryInit] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit];
    const retryBody = JSON.parse(retryInit.body as string);
    expect(retryBody.text).toBe('bold text');
  });
});
