// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YufengApi, hasYufengApiBase } from './api';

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

  it('does not cut an HTML tag in half when truncating', async () => {
    const fetchSpy = mockFetch().mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    const text = `${'x'.repeat(4090)}<a href="https://x.test">link</a>`;
    await new YufengApi('tok').sendMessage('c', text);

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body.text).toBe(`${'x'.repeat(4090)}...`);
    expect(body.text).not.toContain('<');
  });

  it('warns but still returns an empty id when a 2xx body misses message_id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch().mockResolvedValueOnce(jsonResponse(200, {}));

    await expect(new YufengApi('tok').sendMessage('c', 'hi')).resolves.toBe('');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('message_id'));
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

  it('retries a 429 with a non-JSON body after the 5s default backoff', async () => {
    vi.useFakeTimers();
    const fetchSpy = mockFetch()
      .mockResolvedValueOnce(new Response('<html>429 Too Many Requests</html>', { status: 429 }))
      .mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    const pending = new YufengApi('tok').sendMessage('c', 'x');
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe('m');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('falls back to the HTTP Retry-After header on a 429 without retry_after in the body', async () => {
    vi.useFakeTimers();
    const fetchSpy = mockFetch()
      .mockResolvedValueOnce(new Response('', { headers: { 'Retry-After': '3' }, status: 429 }))
      .mockResolvedValueOnce(jsonResponse(200, { message_id: 'm' }));

    const pending = new YufengApi('tok').sendMessage('c', 'x');
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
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

  it('treats a blank value as unconfigured and trims whitespace/trailing slash', async () => {
    vi.stubEnv('YUFENG_API_BASE_URL', '   ');
    expect(hasYufengApiBase()).toBe(false);

    vi.stubEnv('YUFENG_API_BASE_URL', '  https://yufeng-gw.test/  ');
    const fetchSpy = mockFetch().mockResolvedValueOnce(jsonResponse(200, { bot_id: 'b1' }));
    await new YufengApi('tok').getMe();
    expect(fetchSpy.mock.calls[0][0]).toBe('https://yufeng-gw.test/v1/bots/me');
  });
});
