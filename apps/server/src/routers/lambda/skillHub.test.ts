// @vitest-environment node
import { TRPCError } from '@trpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SkillImportError } from '@/server/services/skill/errors';

import { skillHubRouter } from './skillHub';

const mocks = vi.hoisted(() => ({
  config: {} as { apiBaseUrl?: string; enabled: boolean; siteUrl?: string },
  install: vi.fn(),
  installerConstructor: vi.fn(),
}));

vi.mock('@/libs/trpc/lambda', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return { router: trpc.router };
});
vi.mock('@/libs/trpc/lambda/middleware', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return { serverDatabase: trpc.middleware(({ next }) => next({ ctx: { serverDB: {} } })) };
});
vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return { wsCompatProcedure: trpc.procedure };
});
vi.mock('@/business/server/trpc-middlewares/rbacPermission', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return {
    withScopedPermission: (action: string) =>
      trpc.middleware(({ ctx, next }) => {
        if (
          action !== 'agent:update' ||
          (ctx as { workspaceRole?: string }).workspaceRole === 'viewer'
        ) {
          throw new TRPCError({ code: 'FORBIDDEN' });
        }
        return next({ ctx: { workspaceRole: (ctx as { workspaceRole?: string }).workspaceRole } });
      }),
  };
});
vi.mock('@/server/services/skillHub/config', () => ({
  getSkillHubConfig: () => mocks.config,
}));
vi.mock('@/server/services/skillHub/installer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    SkillHubInstaller: class {
      constructor(...args: unknown[]) {
        mocks.installerConstructor(...args);
      }
      install = mocks.install;
    },
  };
});

const ENABLED = {
  apiBaseUrl: 'http://192.168.63.50:3001',
  enabled: true,
  siteUrl: 'http://192.168.63.50:3003/skills',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });

const caller = (workspaceRole = 'member') =>
  skillHubRouter.createCaller({
    userId: 'user',
    workspaceId: 'workspace',
    workspaceRole,
  } as Parameters<typeof skillHubRouter.createCaller>[0]);

const stubFetch = (routes: Record<string, () => Response>) => {
  const fetch = vi.fn(async (input: string | URL) => {
    const { pathname } = new URL(String(input));
    const handler = routes[pathname];
    if (!handler) throw new Error(`unexpected request to ${pathname}`);
    return handler();
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config = ENABLED;
  mocks.install.mockResolvedValue({
    identifier: 'skillhub.demo-skill',
    name: 'Demo Skill',
    status: 'created',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('skillHub.getStatus', () => {
  it('closes the whole feature when env is not configured', async () => {
    mocks.config = { enabled: false };
    const fetch = stubFetch({});

    await expect(caller().getStatus()).resolves.toEqual({ enabled: false });
    await expect(caller().listSkills({})).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(caller().searchSkills({ query: 'x' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(caller().listLabels()).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports the site URL (never the API base) when enabled', async () => {
    await expect(caller().getStatus()).resolves.toEqual({
      enabled: true,
      siteUrl: 'http://192.168.63.50:3003/skills',
    });
  });
});

describe('skillHub reads', () => {
  it('serves the registry list through the server', async () => {
    const fetch = stubFetch({
      '/api/v1/skills': () =>
        json({
          items: [
            {
              displayName: 'TFS RSMP Operations',
              labels: ['开发'],
              latestVersion: { version: '1.0.0' },
              owner: { displayName: '晏斐', handle: '00005158' },
              slug: 'tfs-rsmp-ops',
              stats: { downloads: 14, installsAllTime: 3, stars: 0 },
              summary: '内部 TFS 操作',
              updatedAt: 1_775_199_374_419,
            },
          ],
          nextCursor: null,
          totalCount: 62,
        }),
    });

    const page = await caller().listSkills({ label: '开发', limit: 1 });

    if (!page) throw new Error('expected a page');
    expect(page.totalCount).toBe(62);
    expect(page.items[0]).toMatchObject({ slug: 'tfs-rsmp-ops', latestVersion: '1.0.0' });
    expect(page.items[0].stats).toEqual({ downloads: 14, installs: 3, stars: 0 });

    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0]);
    expect(url.origin).toBe('http://192.168.63.50:3001');
    expect(url.searchParams.get('label')).toBe('开发');
  });

  it('serves search results and labels', async () => {
    stubFetch({
      '/api/v1/search': () =>
        json({
          results: [
            { displayName: 'Demo', slug: 'demo', stats: { downloads: 1 }, version: '2.0.0' },
          ],
        }),
      '/api/v1/skills/labels': () => json({ items: [{ count: 2, label: '开发' }] }),
    });

    await expect(caller().searchSkills({ query: 'demo' })).resolves.toEqual({
      items: [expect.objectContaining({ latestVersion: '2.0.0', slug: 'demo' })],
    });
    await expect(caller().listLabels()).resolves.toEqual({ items: [{ count: 2, label: '开发' }] });
  });

  it('serves the detail contract including SKILL.md', async () => {
    stubFetch({
      '/api/v1/skills/demo': () =>
        json({
          latestVersion: { fileCount: 2, fileSize: 20, version: '1.1.0' },
          skill: { displayName: 'Demo', labels: [], slug: 'demo', stats: {} },
        }),
      '/api/v1/skills/demo/file': () => new Response('# Demo', { status: 200 }),
      '/api/v1/skills/demo/versions': () =>
        json({ items: [{ createdAt: 1, fileCount: 2, fileSize: 20, version: '1.1.0' }] }),
      '/api/v1/skills/demo/versions/1.1.0': () =>
        json({ version: { files: [{ path: 'SKILL.md', size: 6 }] } }),
    });

    await expect(caller().getSkillDetail({ slug: 'demo' })).resolves.toEqual({
      displayName: 'Demo',
      files: [{ path: 'SKILL.md', size: 6 }],
      labels: [],
      owner: undefined,
      selectedVersion: '1.1.0',
      skillMd: '# Demo',
      slug: 'demo',
      stats: { downloads: 0, installs: 0, stars: 0 },
      versions: [{ createdAt: 1, fileCount: 2, fileSize: 20, version: '1.1.0' }],
    });
  });

  it('maps a missing skill onto NOT_FOUND', async () => {
    stubFetch({ '/api/v1/skills/missing': () => json({}, 404) });

    await expect(caller().getSkillDetail({ slug: 'missing' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('skillHub.installSkill', () => {
  it('delegates to the installer with the RBAC-resolved workspace role', async () => {
    await expect(
      caller().installSkill({ overwrite: true, slug: 'demo-skill', version: '1.2.0' }),
    ).resolves.toEqual({
      identifier: 'skillhub.demo-skill',
      name: 'Demo Skill',
      status: 'created',
    });

    expect(mocks.installerConstructor).toHaveBeenCalledWith(
      {},
      'user',
      'workspace',
      expect.anything(),
      ENABLED,
      { workspaceRole: 'member' },
    );
    expect(mocks.install).toHaveBeenCalledWith({
      overwrite: true,
      slug: 'demo-skill',
      version: '1.2.0',
    });
  });

  it('applies the write gate before touching the registry', async () => {
    await expect(caller('viewer').installSkill({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(mocks.installerConstructor).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it('reports an already-installed skill as CONFLICT', async () => {
    mocks.install.mockRejectedValue(
      new SkillImportError('Skill "Demo Skill" is already installed from SkillHub', 'CONFLICT'),
    );

    await expect(caller().installSkill({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Skill "Demo Skill" is already installed from SkillHub',
    });
  });

  it('reports an over-limit package as BAD_REQUEST', async () => {
    const { SkillHubError } = await import('@/server/services/skillHub/errors');
    mocks.install.mockRejectedValue(new SkillHubError('too big', 'LIMIT_EXCEEDED'));

    await expect(caller().installSkill({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});
