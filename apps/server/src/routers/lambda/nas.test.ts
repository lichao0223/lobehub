// @vitest-environment node
import type { NasDirectoryEntry, NasSourceItemView } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { nasRouter } from './nas';

const mocks = vi.hoisted(() => ({
  assertKnowledgeBaseAccess: vi.fn(),
  listDirectories: vi.fn(),
  listSources: vi.fn(),
  scheduleSweep: vi.fn(),
}));

vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return { wsCompatProcedure: trpc.procedure };
});
vi.mock('@/libs/trpc/lambda/middleware', async () => {
  const { trpc } = await import('@/libs/trpc/lambda/init');
  return {
    serverDatabase: trpc.middleware((opts) =>
      opts.next({ ctx: { ...opts.ctx, serverDB: {} as never } }),
    ),
  };
});
vi.mock('@/business/server/nas/nasSources', () => ({
  createNasSourcesService: vi.fn(function () {
    return {
      listDirectories: mocks.listDirectories,
      listSources: mocks.listSources,
    };
  }),
}));
vi.mock('@/server/services/nas/bindings', () => ({
  createNasBindingService: vi.fn(function () {
    return { assertKnowledgeBaseAccess: mocks.assertKnowledgeBaseAccess };
  }),
}));
vi.mock('@/server/services/nas/sweep', () => ({ scheduleNasSweep: mocks.scheduleSweep }));

const caller = nasRouter.createCaller({ userId: 'user-1' } as never);

const entries: NasDirectoryEntry[] = [
  { isDir: true, name: '报销流程', path: 'knowledge/报销流程' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.assertKnowledgeBaseAccess.mockResolvedValue(undefined);
  mocks.listDirectories.mockResolvedValue({ entries });
});

describe('nas.listNasDirectories', () => {
  it('requires the knowledge base id and scopes the listing to it', async () => {
    await expect(
      caller.listNasDirectories({ path: 'knowledge', sourceId: 'src-1' } as never),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(mocks.listDirectories).not.toHaveBeenCalled();

    const result = await caller.listNasDirectories({
      knowledgeBaseId: 'kb-1',
      path: 'knowledge/报销流程',
      sourceId: 'src-1',
    });

    expect(result).toEqual({ entries });
    expect(mocks.assertKnowledgeBaseAccess).toHaveBeenCalledWith('kb-1');
    expect(mocks.listDirectories).toHaveBeenCalledWith({
      path: 'knowledge/报销流程',
      sourceId: 'src-1',
      withinBasePath: true,
    });
  });

  it('refuses to list a directory for a knowledge base the caller cannot write', async () => {
    mocks.assertKnowledgeBaseAccess.mockRejectedValue(
      new TRPCError({ code: 'NOT_FOUND', message: 'Knowledge base not found.' }),
    );

    await expect(
      caller.listNasDirectories({
        knowledgeBaseId: 'kb-other',
        path: 'knowledge',
        sourceId: 'src-1',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.listDirectories).not.toHaveBeenCalled();
  });

  it('lists sources without credentials', async () => {
    const view: NasSourceItemView = {
      basePath: 'knowledge',
      createdAt: '2026-12-23T10:00:00.000Z',
      credentialConfigured: true,
      host: '192.168.1.20',
      id: 'src-1',
      lastCheckedAt: null,
      lastError: null,
      name: 'Office NAS',
      port: 445,
      protocol: 'smb3',
      share: 'office',
      status: 'ok',
      updatedAt: '2026-12-23T10:00:00.000Z',
      username: 'nasuser',
    };
    mocks.listSources.mockResolvedValue([view]);

    const [option] = await caller.listNasSources();

    expect(option).toEqual({
      basePath: 'knowledge',
      host: '192.168.1.20',
      id: 'src-1',
      name: 'Office NAS',
      share: 'office',
      status: 'ok',
    });
    expect(option).not.toHaveProperty('password');
    expect(option).not.toHaveProperty('username');
  });
});
