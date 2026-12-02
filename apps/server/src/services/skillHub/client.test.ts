// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SkillHubClient } from './client';
import { type SkillHubConfig } from './config';

const config: SkillHubConfig = {
  apiBaseUrl: 'http://192.168.63.50:3001',
  enabled: true,
  siteUrl: 'http://192.168.63.50:3003/skills',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });

const text = (body: string) => new Response(body, { status: 200 });

/** Routes each call by pathname so one mock can serve a multi-request flow. */
const stubFetch = (routes: Record<string, () => Response>) => {
  const fetch = vi.fn(async (input: string | URL) => {
    const { pathname } = new URL(String(input));
    const handler = routes[pathname];
    if (!handler) throw new Error(`unexpected request to ${pathname}`);
    return handler();
  });
  vi.stubGlobal('fetch', fetch);
  return { client: new SkillHubClient(config), fetch };
};

const item = {
  displayName: 'TFS RSMP Operations',
  labels: ['开发'],
  latestVersion: { fileCount: 2, fileSize: 18083, version: '1.0.0' },
  owner: { displayName: '晏斐', handle: '00005158' },
  slug: 'tfs-rsmp-ops',
  stats: { downloads: 14, installsAllTime: 3, installsCurrent: 1, stars: 5, versions: 1 },
  summary: '内部 TFS 操作',
  updatedAt: 1_775_199_374_419,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SkillHubClient request assembly', () => {
  it('maps list params onto the registry query', async () => {
    const { client, fetch } = stubFetch({
      '/api/v1/skills': () => json({ items: [], totalCount: 0 }),
    });

    await client.listSkills({
      cursor: 'c1',
      dir: 'desc',
      label: '开发',
      limit: 20,
      sort: 'downloads',
    });

    const [requested] = fetch.mock.calls[0] as unknown as [string];
    const url = new URL(requested);
    expect(url.origin + url.pathname).toBe('http://192.168.63.50:3001/api/v1/skills');
    expect(url.searchParams.get('cursor')).toBe('c1');
    expect(url.searchParams.get('dir')).toBe('desc');
    expect(url.searchParams.get('label')).toBe('开发');
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('sort')).toBe('downloads');
  });

  it('leaves unset list params out of the query', async () => {
    const { client, fetch } = stubFetch({
      '/api/v1/skills': () => json({ items: [], totalCount: 0 }),
    });

    await client.listSkills({ label: '', limit: undefined });

    const [requested] = fetch.mock.calls[0] as unknown as [string];
    expect(new URL(requested).search).toBe('');
  });

  it('searches with q / limit / label', async () => {
    const { client, fetch } = stubFetch({
      '/api/v1/search': () => json({ results: [] }),
    });

    await client.searchSkills({ label: '开发', limit: 5, query: '报工' });

    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0]);
    expect(url.searchParams.get('q')).toBe('报工');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('label')).toBe('开发');
  });

  it('requests the version manifest with an encoded slug', async () => {
    const { client, fetch } = stubFetch({
      '/api/v1/skills/a%2Fb/versions/1.0.0': () => json({ version: { files: [] } }),
    });

    await client.getVersionFiles('a/b', '1.0.0');

    expect((fetch.mock.calls[0] as unknown as [string])[0]).toContain(
      '/api/v1/skills/a%2Fb/versions/1.0.0',
    );
  });
});

describe('SkillHubClient mapping', () => {
  it('maps a list page into the frozen contract', async () => {
    const { client } = stubFetch({
      '/api/v1/skills': () => json({ items: [item], nextCursor: 'c2', totalCount: 62 }),
    });

    expect(await client.listSkills({ limit: 1 })).toEqual({
      items: [
        {
          displayName: 'TFS RSMP Operations',
          labels: ['开发'],
          latestVersion: '1.0.0',
          owner: { displayName: '晏斐', handle: '00005158' },
          slug: 'tfs-rsmp-ops',
          stats: { downloads: 14, installs: 3, stars: 5 },
          summary: '内部 TFS 操作',
          updatedAt: 1_775_199_374_419,
        },
      ],
      nextCursor: 'c2',
      totalCount: 62,
    });
  });

  it('falls back to tags.latest, the handle and installsCurrent when the registry omits fields', async () => {
    const { client } = stubFetch({
      '/api/v1/skills': () =>
        json({
          items: [
            {
              labels: undefined,
              owner: { handle: '00005158' },
              slug: 'bare',
              stats: { installsCurrent: 2 },
              tags: { latest: '0.9.0' },
            },
          ],
          totalCount: 1,
        }),
    });

    expect((await client.listSkills({})).items[0]).toEqual({
      displayName: 'bare',
      labels: [],
      latestVersion: '0.9.0',
      owner: { displayName: '00005158', handle: '00005158' },
      slug: 'bare',
      stats: { downloads: 0, installs: 2, stars: 0 },
      updatedAt: 0,
    });
  });

  it('drops entries without a slug instead of failing the page', async () => {
    const { client } = stubFetch({
      '/api/v1/skills': () => json({ items: [{ displayName: 'x' }, item], totalCount: 2 }),
    });

    expect((await client.listSkills({})).items.map((entry) => entry.slug)).toEqual([
      'tfs-rsmp-ops',
    ]);
  });

  it('maps search results, which carry the latest version flat', async () => {
    const { client } = stubFetch({
      '/api/v1/search': () =>
        json({ results: [{ ...item, latestVersion: undefined, version: '1.0.1' }] }),
    });

    const { items } = await client.searchSkills({ query: 'tfs' });
    expect(items[0].latestVersion).toBe('1.0.1');
  });

  it('maps labels and skips malformed ones', async () => {
    const { client } = stubFetch({
      '/api/v1/skills/labels': () =>
        json({ items: [{ count: 3, label: '开发' }, { count: 1 }, { label: 'ops' }] }),
    });

    expect(await client.listLabels()).toEqual([
      { count: 3, label: '开发' },
      { count: 0, label: 'ops' },
    ]);
  });
});

describe('SkillHubClient version resolution', () => {
  const detailRoutes = () => ({
    '/api/v1/skills/demo': () =>
      json({
        latestVersion: { fileCount: 2, fileSize: 10, version: '1.1.0' },
        owner: { displayName: '晏斐', handle: '00005158' },
        skill: {
          displayName: 'Demo',
          labels: ['ops'],
          slug: 'demo',
          stats: { downloads: 1 },
          summary: 'demo skill',
        },
      }),
    '/api/v1/skills/demo/file': () => text('# Demo\n\nhello'),
    '/api/v1/skills/demo/versions': () =>
      json({
        items: [
          { createdAt: 20, fileCount: 2, fileSize: 10, version: '1.1.0' },
          { createdAt: 10, fileCount: 1, fileSize: 5, version: '1.0.0' },
        ],
      }),
    '/api/v1/skills/demo/versions/1.0.0': () =>
      json({ version: { files: [{ path: 'SKILL.md', sha256: 'a'.repeat(64), size: 13 }] } }),
    '/api/v1/skills/demo/versions/1.1.0': () =>
      json({
        version: {
          files: [
            { path: 'SKILL.md', size: 13 },
            { path: 'scripts/run.py', size: 42 },
          ],
        },
      }),
  });

  it('defaults to the latest published version and returns SKILL.md plus the file list', async () => {
    const { client } = stubFetch(detailRoutes());

    const detail = await client.getSkillDetail('demo');

    expect(detail).toEqual({
      displayName: 'Demo',
      files: [
        { path: 'SKILL.md', size: 13 },
        { path: 'scripts/run.py', size: 42 },
      ],
      labels: ['ops'],
      owner: { displayName: '晏斐', handle: '00005158' },
      selectedVersion: '1.1.0',
      skillMd: '# Demo\n\nhello',
      slug: 'demo',
      stats: { downloads: 1, installs: 0, stars: 0 },
      summary: 'demo skill',
      versions: [
        { createdAt: 20, fileCount: 2, fileSize: 10, version: '1.1.0' },
        { createdAt: 10, fileCount: 1, fileSize: 5, version: '1.0.0' },
      ],
    });
  });

  it('honours an explicit version', async () => {
    const { client, fetch } = stubFetch(detailRoutes());

    const detail = await client.getSkillDetail('demo', '1.0.0');

    expect(detail.selectedVersion).toBe('1.0.0');
    expect(detail.files).toEqual([{ path: 'SKILL.md', size: 13 }]);
    const requested = fetch.mock.calls.map((call) => String(call[0])).join('\n');
    expect(requested).toContain('version=1.0.0');
  });

  it('rejects a version that the registry does not publish', async () => {
    const { client } = stubFetch(detailRoutes());

    await expect(client.getSkillDetail('demo', '9.9.9')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects a package without SKILL.md', async () => {
    const { client } = stubFetch({
      ...detailRoutes(),
      '/api/v1/skills/demo/versions/1.1.0': () =>
        json({ version: { files: [{ path: 'readme.md', size: 13 }] } }),
    });

    await expect(client.getSkillDetail('demo')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('SkillHubClient failures', () => {
  it('maps a 404 to NOT_FOUND', async () => {
    const { client } = stubFetch({ '/api/v1/skills/missing': () => json({}, 404) });

    await expect(client.getSkillMeta('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('maps a 5xx to UPSTREAM_ERROR carrying the status', async () => {
    const { client } = stubFetch({ '/api/v1/skills': () => json({}, 502) });

    await expect(client.listSkills({})).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      status: 502,
    });
  });

  it('maps an unreachable registry to UPSTREAM_ERROR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const client = new SkillHubClient(config);

    await expect(client.listSkills({})).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('reports a timeout as UPSTREAM_ERROR with the configured budget', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      }),
    );
    const client = new SkillHubClient(config);

    await expect(client.listSkills({})).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      message: expect.stringContaining('10s'),
    });
  });

  it('rejects a 2xx payload that is not the expected shape', async () => {
    const { client } = stubFetch({ '/api/v1/skills': () => json({ items: 'nope' }) });

    await expect(client.listSkills({})).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('refuses every request when SkillHub is not configured', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const client = new SkillHubClient({ enabled: false });

    await expect(client.listSkills({})).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(client.listLabels()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(client.getSkillDetail('demo')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
