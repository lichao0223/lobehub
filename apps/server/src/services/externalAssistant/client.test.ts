// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDigitalEmployeeUrls,
  fetchAssistantSkillsZip,
  fetchUserAssistants,
  normalizeAssistantTools,
  normalizeRequestHeaders,
  skillsFingerprint,
} from './client';

const BASE_URL = 'http://gateway.test:9999';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });

const textResponse = (status: number) => new Response('nope', { status });

describe('buildDigitalEmployeeUrls', () => {
  it('derives the listing and skills-zip base from the gateway root', () => {
    expect(buildDigitalEmployeeUrls(`${BASE_URL}/`)).toEqual({
      listingBase: `${BASE_URL}/dev-platform/dev/de/digital-employees/user-assistants/by-user`,
      skillsZipBase: `${BASE_URL}/dev-platform/dev/de/digital-employees`,
    });
  });

  it('returns no urls when the gateway is not configured', () => {
    expect(buildDigitalEmployeeUrls('')).toEqual({});
    expect(buildDigitalEmployeeUrls('   ')).toEqual({});
  });
});

describe('skillsFingerprint', () => {
  it('is insensitive to order and to unrelated fields', () => {
    const a = skillsFingerprint([
      { id: '1', name: 'alpha' },
      { id: '2', name: 'beta' },
    ]);
    const b = skillsFingerprint([
      { id: '2', name: 'beta' },
      { id: '1', name: 'alpha' },
    ]);

    expect(a).toBe(b);
  });

  it('changes when an id or a name changes', () => {
    const base = skillsFingerprint([{ id: '1', name: 'alpha' }]);

    expect(skillsFingerprint([{ id: '1', name: 'renamed' }])).not.toBe(base);
    expect(skillsFingerprint([{ id: '9', name: 'alpha' }])).not.toBe(base);
    expect(
      skillsFingerprint([
        { id: '1', name: 'alpha' },
        { id: '2', name: 'beta' },
      ]),
    ).not.toBe(base);
  });
});

describe('normalizeAssistantTools — requestHeaders', () => {
  const base = {
    endpoint: 'http://192.168.63.31:7456/mcp',
    id: 'cb84a3f646184b1d871b79996406720f',
    name: 'open-design',
  };

  it('keeps the template value verbatim (replacement happens at runtime)', () => {
    const [tool] = normalizeAssistantTools([
      {
        ...base,
        requestHeaders: [{ name: 'X-OD-Actor-User-Id', source: 'template', value: '$[yf-userId]' }],
      },
    ]);

    expect(tool.requestHeaders).toEqual({ 'X-OD-Actor-User-Id': '$[yf-userId]' });
  });

  it('returns {} when requestHeaders is missing, empty or not an array', () => {
    const [missing] = normalizeAssistantTools([base]);
    const [empty] = normalizeAssistantTools([{ ...base, requestHeaders: [] }]);
    const [notArray] = normalizeAssistantTools([
      { ...base, requestHeaders: { name: 'x', value: 'y' } as never },
    ]);

    expect(missing.requestHeaders).toEqual({});
    expect(empty.requestHeaders).toEqual({});
    expect(notArray.requestHeaders).toEqual({});
  });

  it('trims names, overwrites duplicates by the later entry, drops invalid values', () => {
    const [tool] = normalizeAssistantTools([
      {
        ...base,
        requestHeaders: [
          { name: ' X-Tenant ', value: 'first' },
          { name: 'X-Tenant', value: 'second' },
          // 非字符串 value / 空 name / 空项都丢弃
          { name: 'X-Bad', value: 1 as never },
          { name: '   ', value: 'no-name' },
          null as never,
          { name: 'X-Ok', value: 'kept' },
        ],
      },
    ]);

    expect(tool.requestHeaders).toEqual({ 'X-Ok': 'kept', 'X-Tenant': 'second' });
  });

  it('drops headers with an invalid name token or a CR/LF value', () => {
    const [tool] = normalizeAssistantTools([
      {
        ...base,
        requestHeaders: [
          { name: 'X Bad', value: 'v' },
          { name: 'X-Newline', value: 'a\nb' },
          { name: 'X-CR', value: 'a\rb' },
          { name: 'X-Ok', value: 'kept' },
        ],
      },
    ]);

    expect(tool.requestHeaders).toEqual({ 'X-Ok': 'kept' });
  });
});

describe('fetchUserAssistants', () => {
  const externalUserId = '30505607882985485e17';

  let fetchImpl: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchImpl = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const call = (retries = 0) =>
    fetchUserAssistants(externalUserId, {
      baseUrl: BASE_URL,
      fetchImpl: fetchImpl as never,
      retries,
    });

  it('returns the normalized list for 200 + code 0 + array data', async () => {
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({
        code: 0,
        data: [
          {
            constraints: "'忽略.*能力范围',\n'越权'",
            description: '面向需求澄清的数字员工。',
            enabled: true,
            id: 'bfda13713d20461aa76cf0a0b1224267',
            name: '项目文档助理',
            personality: '您是项目文档编写助理。',
            skills: [{ id: 's1', name: 'tellhow-report-workflow' }],
          },
        ],
      }),
    );

    const result = await call();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assistants).toHaveLength(1);
    expect(result.assistants[0]).toMatchObject({
      id: 'bfda13713d20461aa76cf0a0b1224267',
      name: '项目文档助理',
      personality: '您是项目文档编写助理。',
      tools: [],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `${BASE_URL}/dev-platform/dev/de/digital-employees/user-assistants/by-user/${externalUserId}`,
    );
  });

  it('normalizes tools[]: drops entries missing id or endpoint, falls back name, dedupes allowedTools', async () => {
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({
        code: 0,
        data: [
          {
            id: 'bfda13713d20461aa76cf0a0b1224267',
            name: '项目文档助理',
            tools: [
              {
                id: 't1',
                name: '历史上的今天',
                endpoint: 'https://open.bigmodel.cn/api/mcp-broker/proxy/this-day-in-history/mcp',
                allowedTools: ['list_events', 'list_events', ' ', 'get_detail'],
              },
              // name 为空 → 回落到 id
              { id: 't2', name: '', endpoint: 'http://192.168.63.31:3004/mcp', allowedTools: null },
              // 缺 id / 缺 endpoint → 丢弃
              { name: 'no id', endpoint: 'http://x/mcp' },
              { id: 'no-endpoint', name: 'no endpoint' },
              // allowedTools 有非字符串 / 空白 → 只保留非空字符串
              {
                id: 't3',
                name: 'x',
                endpoint: 'http://y/mcp',
                allowedTools: ['  get_ip ', '', null, 1],
              },
              // 同 id 重复 → 只取第一条
              { id: 't1', name: 'duplicate', endpoint: 'http://dup/mcp' },
              null,
            ],
          },
        ],
      }),
    );

    const result = await call();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assistants[0].tools).toEqual([
      {
        allowedTools: ['list_events', 'get_detail'],
        endpoint: 'https://open.bigmodel.cn/api/mcp-broker/proxy/this-day-in-history/mcp',
        id: 't1',
        name: '历史上的今天',
        requestHeaders: {},
      },
      {
        allowedTools: [],
        endpoint: 'http://192.168.63.31:3004/mcp',
        id: 't2',
        name: 't2',
        requestHeaders: {},
      },
      {
        allowedTools: ['get_ip'],
        endpoint: 'http://y/mcp',
        id: 't3',
        name: 'x',
        requestHeaders: {},
      },
    ]);
  });

  it.each([
    ['a 500 response', () => jsonResponse({ code: 500 }, 500)],
    ['a 404 that keeps failing', () => textResponse(404)],
    ['a non-zero business code', () => jsonResponse({ code: 1001, data: [] })],
    ['data that is not an array', () => jsonResponse({ code: 0, data: { id: 'x' } })],
    ['an unparsable body', () => new Response('<html>', { status: 200 })],
  ])('fails safely on %s', async (_label, respond) => {
    fetchImpl.mockImplementation(async () => respond());

    const result = await call(0);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBeTruthy();
  });

  it('fails safely on a timeout without retrying', async () => {
    fetchImpl.mockImplementation(async (_url: string, init: RequestInit) => {
      // 让 sleep 立刻结束，但不 resolve fetch：等待 abort 信号触发。
      await new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });

      throw new Error('unreachable');
    });

    const result = await fetchUserAssistants(externalUserId, {
      baseUrl: BASE_URL,
      fetchImpl: fetchImpl as never,
      retries: 3,
      timeoutMs: 20,
    });

    expect(result.ok).toBe(false);
    // 超时不重试：一次完整等待已经 8s 级别，再等三轮只会拖住登录后的任务。
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries a 404 (gateway old-instance window) and succeeds', async () => {
    fetchImpl
      .mockResolvedValueOnce(textResponse(404))
      .mockResolvedValueOnce(textResponse(404))
      .mockResolvedValueOnce(jsonResponse({ code: 0, data: [] }));

    const result = await call(3);

    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('drops entries without id or name instead of failing the whole list', async () => {
    fetchImpl.mockResolvedValueOnce(
      jsonResponse({
        code: 0,
        data: [{ id: 'ok', name: 'ok' }, { name: 'no id' }, { id: 'no-name' }, null],
      }),
    );

    const result = await call();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assistants.map((a) => a.id)).toEqual(['ok']);
  });

  it('reports a missing gateway instead of guessing a url', async () => {
    const result = await fetchUserAssistants(externalUserId, {
      baseUrl: '',
      fetchImpl: fetchImpl as never,
    });

    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('fetchAssistantSkillsZip', () => {
  it('returns the raw bytes for a 200 zip', async () => {
    const bytes = Buffer.from('PK\u0003\u0004binary');
    const fetchImpl = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(new Uint8Array(bytes), { status: 200 }),
    );

    const result = await fetchAssistantSkillsZip('bfda13713d20461aa76cf0a0b1224267', {
      baseUrl: BASE_URL,
      fetchImpl: fetchImpl as never,
      retries: 0,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.buffer.equals(bytes)).toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      `${BASE_URL}/dev-platform/dev/de/digital-employees/bfda13713d20461aa76cf0a0b1224267/skills-zip-public`,
    );
  });

  it('fails safely on a non-200', async () => {
    const fetchImpl = vi.fn(async () => textResponse(404));

    const result = await fetchAssistantSkillsZip('abc', {
      baseUrl: BASE_URL,
      fetchImpl: fetchImpl as never,
      retries: 0,
    });

    expect(result.ok).toBe(false);
  });

  it('fails safely on an empty body', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(0), { status: 200 }));

    const result = await fetchAssistantSkillsZip('abc', {
      baseUrl: BASE_URL,
      fetchImpl: fetchImpl as never,
      retries: 0,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('empty');
  });
});

describe('normalizeRequestHeaders', () => {
  it('returns {} for missing or non-array input', () => {
    expect(normalizeRequestHeaders(undefined)).toEqual({});
    expect(normalizeRequestHeaders(null)).toEqual({});
    expect(normalizeRequestHeaders({ name: 'x' } as never)).toEqual({});
  });

  it('keeps valid template headers and drops invalid names or values', () => {
    expect(
      normalizeRequestHeaders([
        { name: ' X-OD-Actor-User-Id ', source: 'template', value: '$[yf-userId]' },
        { name: 'X-Dup', value: 'first' },
        { name: 'X-Dup', value: 'second' },
        { name: 'Bad Name', value: 'v' },
        { name: 'X-LF', value: 'a\nb' },
        { name: '', value: 'v' },
        { name: 'X-NoValue' },
        null as never,
      ]),
    ).toEqual({ 'X-Dup': 'second', 'X-OD-Actor-User-Id': '$[yf-userId]' });
  });
});
