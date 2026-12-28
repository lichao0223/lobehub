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
});
