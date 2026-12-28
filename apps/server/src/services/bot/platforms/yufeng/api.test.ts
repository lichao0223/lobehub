// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YufengApi, YufengApiError, hasYufengApiBase } from './api';

const BASE = 'https://yufeng-gw.test';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  });

const errorResponse = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  jsonResponse(status, { error: { code, message: `boom (${code})`, ...extra } });

const mockFetch = (): ReturnType<typeof vi.fn> => vi.spyOn(globalThis, 'fetch');

beforeEach(() => {
  vi.stubEnv('YUFENG_API_BASE_URL', BASE);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('B2 setWebhook registration body', () => {
  it('PUTs the webhook with derived secret and event list', async () => {
    const fetchSpy = mockFetch().mockResolvedValueOnce(new Response(null, { status: 204 }));

    await new YufengApi('tok-123').setWebhook(
      'https://lobe.test/api/agent/webhooks/yufeng/b1',
      'sec',
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/v1/bots/me/webhook`);
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-123');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      events: ['message.created', 'callback.pressed'],
      secret_token: 'sec',
      webhook_url: 'https://lobe.test/api/agent/webhooks/yufeng/b1',
    });
  });
});

describe('B4 sendMessage / B3 deleteWebhook status handling', () => {
  it('returns message_id from a 200 JSON body', async () => {
    mockFetch().mockResolvedValueOnce(jsonResponse(200, { message_id: 'm-9' }));

    const id = await new YufengApi('tok').sendMessage('chat-1', '<b>hi</b>');
    expect(id).toBe('m-9');
  });

  it('treats a 204 (no body) as success', async () => {
    mockFetch().mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(new YufengApi('tok').deleteWebhook()).resolves.toBeUndefined();
  });

  it('maps a non-2xx error envelope onto YufengApiError.code', async () => {
    mockFetch().mockResolvedValueOnce(errorResponse(400, 'text_invalid_markup'));

    const api = new YufengApi('tok');
    await expect(api.sendMessage('c', 'x')).rejects.toMatchObject({
      code: 'text_invalid_markup',
      status: 400,
    });
  });

  it('truncates text beyond the 4096 limit', async () => {
    const fetchSpy = mockFetch().mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    await new YufengApi('tok').sendMessage('c', 'x'.repeat(5000));

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body.text).toHaveLength(4096);
    expect((body.text as string).endsWith('...')).toBe(true);
  });
});

describe('retries (B0)', () => {
  it('retries once on a transient network error', async () => {
    const fetchSpy = mockFetch()
      .mockRejectedValueOnce(new Error('fetch failed: ECONNRESET'))
      .mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    await expect(new YufengApi('tok').sendMessage('c', 'x')).resolves.toBe('m');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('waits retry_after on 429 then retries once', async () => {
    vi.useFakeTimers();
    const fetchSpy = mockFetch()
      .mockResolvedValueOnce(errorResponse(429, 'rate_limited', { retry_after: 2 }))
      .mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    const pending = new YufengApi('tok').sendMessage('c', 'x');
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toBe('m');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not retry a permanent recipient_blocked error', async () => {
    const fetchSpy = mockFetch().mockResolvedValueOnce(errorResponse(403, 'recipient_blocked'));

    await expect(new YufengApi('tok').sendMessage('c', 'x')).rejects.toMatchObject({
      code: 'recipient_blocked',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('YUFENG_API_BASE_URL not configured', () => {
  it('hasYufengApiBase is false and outbound calls throw internal', async () => {
    vi.stubEnv('YUFENG_API_BASE_URL', '');
    expect(hasYufengApiBase()).toBe(false);

    const fetchSpy = mockFetch();
    await expect(new YufengApi('tok').getMe()).rejects.toMatchObject({ code: 'internal' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('hasYufengApiBase is true when configured', () => {
    expect(hasYufengApiBase()).toBe(true);
  });
});
