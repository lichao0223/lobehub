// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YufengClientFactory, YufengWebhookClient } from './client';

const makeConfig = (credentials: Record<string, string>) => ({
  applicationId: credentials.botId,
  credentials,
  platform: 'yufeng',
  settings: {},
});

const makeContext = () => ({ appUrl: 'https://lobe.test/' }) as any;

const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.stubEnv('YUFENG_API_BASE_URL', 'https://yufeng-gw.test');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('YufengClientFactory.validateCredentials', () => {
  it('requires botId and botToken', async () => {
    const result = await new YufengClientFactory().validateCredentials({});
    expect(result.valid).toBe(false);
    expect(result.errors?.map((e) => e.field).sort()).toEqual(['botId', 'botToken']);
  });

  it('rejects when YUFENG_API_BASE_URL is not configured (channel cannot go outbound)', async () => {
    vi.stubEnv('YUFENG_API_BASE_URL', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const result = await new YufengClientFactory().validateCredentials({
      botId: 'b1',
      botToken: 'tok',
    });

    expect(result.valid).toBe(false);
    expect(result.errors?.[0]?.message).toContain('YUFENG_API_BASE_URL');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects a token whose B1 bot_id does not match the configured botId', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes(200, { bot_id: 'other-bot', name: 'X' }),
    );

    const result = await new YufengClientFactory().validateCredentials({
      botId: 'b1',
      botToken: 'tok',
    });

    expect(result.valid).toBe(false);
    expect(result.errors?.[0]?.field).toBe('botId');
    expect(result.errors?.[0]?.message).toContain('other-bot');
  });

  it('rejects a 200 body missing bot_id (including an empty body)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonRes(200, { name: 'X' }));

    const missing = await new YufengClientFactory().validateCredentials({
      botId: 'b1',
      botToken: 'tok',
    });
    expect(missing.valid).toBe(false);
    expect(missing.errors?.[0]?.field).toBe('botToken');
    expect(missing.errors?.[0]?.message).toContain('missing bot_id');

    fetchSpy.mockResolvedValueOnce(new Response('', { status: 200 }));
    const empty = await new YufengClientFactory().validateCredentials({
      botId: 'b1',
      botToken: 'tok',
    });
    expect(empty.valid).toBe(false);
    expect(empty.errors?.[0]?.message).toContain('missing bot_id');
  });

  it('accepts when B1 identity matches', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes(200, { bot_id: 'b1', name: 'Lobe Assistant' }),
    );

    await expect(
      new YufengClientFactory().validateCredentials({ botId: 'b1', botToken: 'tok' }),
    ).resolves.toEqual({ valid: true });
  });
});

describe('YufengWebhookClient', () => {
  it('exposes the yufeng platform id and the botId as applicationId', () => {
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );
    expect(client.id).toBe('yufeng');
    expect(client.applicationId).toBe('b1');
  });

  it('builds the adapter map and decodes thread ids', () => {
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );

    const adapters = client.createAdapter();
    expect(adapters.yufeng.botUserId).toBe('b1');

    expect(client.extractChatId('yufeng:b1:chat-9')).toBe('chat-9');
    expect(client.parseMessageId('yufeng:b1:chat-9#m-3')).toBe('m-3');
  });

  it('registers the webhook against the app URL on start (B2)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );

    await client.start();

    const call = fetchSpy.mock.calls.find(([u]) => String(u).includes('/v1/bots/me/webhook'))!;
    const [url, init] = call as [string, RequestInit];
    expect(url).toBe('https://yufeng-gw.test/v1/bots/me/webhook');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(init.body as string);
    expect(body.webhook_url).toBe('https://lobe.test/api/agent/webhooks/yufeng/b1');
    expect(body.secret_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('owns a single markdown→HTML conversion (no formatMarkdown override)', async () => {
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );
    expect((client as any).formatMarkdown).toBeUndefined();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonRes(200, { message_id: 'm-1' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const messenger = client.getMessenger('yufeng:b1:chat-9');

    await messenger.createMessage('**bold**');
    const createBody = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(createBody.text).toBe('<b>bold</b>');

    await messenger.editMessage('yufeng:b1:chat-9#m-1', '*ital*');
    const [editUrl, editInit] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(editUrl).toBe('https://yufeng-gw.test/v1/chats/chat-9/messages/m-1');
    expect(editInit.method).toBe('PATCH');
    expect(JSON.parse(editInit.body as string).text).toBe('<i>ital</i>');
  });

  it('getMessenger degrades B5 not_modified / message_not_found / text_invalid_markup', async () => {
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );
    const messenger = client.getMessenger('yufeng:b1:chat-9');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    fetchSpy.mockResolvedValueOnce(
      jsonRes(400, { error: { code: 'not_modified', message: 'same' } }),
    );
    await expect(messenger.editMessage('yufeng:b1:chat-9#m-1', 'x')).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'message_not_found', message: 'gone' } }),
      )
      .mockResolvedValueOnce(jsonRes(200, { message_id: 'm-2' }));
    await messenger.editMessage('yufeng:b1:chat-9#m-1', '**bold**');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const [createUrl, createInit] = fetchSpy.mock.calls[2] as [string, RequestInit];
    expect(createUrl).toBe('https://yufeng-gw.test/v1/chats/chat-9/messages');
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(createInit.body as string).text).toBe('<b>bold</b>');

    fetchSpy
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'text_invalid_markup', message: 'bad tags' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await messenger.editMessage('yufeng:b1:chat-9#m-1', '**bold**');
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    const [retryUrl, retryInit] = fetchSpy.mock.calls[4] as [string, RequestInit];
    expect(retryUrl).toBe('https://yufeng-gw.test/v1/chats/chat-9/messages/m-1');
    expect(retryInit.method).toBe('PATCH');
    expect(JSON.parse(retryInit.body as string).text).toBe('bold');
  });

  it('getMessenger createMessage falls back to stripped text on text_invalid_markup', async () => {
    const client = new YufengWebhookClient(
      makeConfig({ botId: 'b1', botToken: 'tok' }),
      makeContext(),
    );
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonRes(400, { error: { code: 'text_invalid_markup', message: 'bad tags' } }),
      )
      .mockResolvedValueOnce(jsonRes(200, { message_id: 'm-3' }));

    await client.getMessenger('yufeng:b1:chat-9').createMessage('**bold**');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse((fetchSpy.mock.calls[1][1] as RequestInit).body as string);
    expect(retryBody.text).toBe('bold');
  });
});
