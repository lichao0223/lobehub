import type { NasBindingInput } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { nasSyncBindings } from '@/database/schemas';
import { nasSources } from '@/database/schemas';

import { NasBindingService, normalizeBindingPath } from './bindings';

const { mockFindById, mockScheduleSweep } = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockScheduleSweep: vi.fn(),
}));

vi.mock('@/database/models/knowledgeBase', () => ({
  KnowledgeBaseModel: vi.fn(function () {
    return { findById: mockFindById };
  }),
}));
vi.mock('@/server/services/nas/sweep', () => ({ scheduleNasSweep: mockScheduleSweep }));

type BindingRow = typeof nasSyncBindings.$inferSelect;

const now = new Date('2026-12-23T10:00:00.000Z');

const makeBinding = (overrides: Partial<BindingRow> = {}): BindingRow => ({
  createdAt: now,
  fileCount: 0,
  fileTypes: ['documents'],
  frequencyMinutes: 0,
  id: 'nasb_created',
  includeSubfolders: true,
  knowledgeBaseId: 'kb-1',
  lastError: null,
  lastSyncAt: null,
  nextSyncAt: now,
  path: 'inbox',
  progress: null,
  sourceId: 'source-1',
  stats: null,
  status: 'pending',
  updatedAt: now,
  userId: 'user-1',
  workspaceId: null,
  ...overrides,
});

class FakeBindingDb {
  readonly inserted: Record<string, unknown>[] = [];
  sourceExists = true;

  select() {
    return {
      from: (table: unknown) => ({
        where: () => ({
          limit: async () =>
            table === nasSources && this.sourceExists ? [{ id: 'source-1' }] : [],
        }),
      }),
    };
  }

  insert() {
    return {
      values: (value: Record<string, unknown>) => {
        this.inserted.push(value);
        return { returning: async () => [makeBinding(value as Partial<BindingRow>)] };
      },
    };
  }
}

const validInput: NasBindingInput = {
  fileTypes: ['documents', 'documents'],
  frequencyMinutes: 0,
  includeSubfolders: true,
  knowledgeBaseId: 'kb-1',
  path: '/inbox\\manual/',
  sourceId: 'source-1',
};

describe('NAS binding validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindById.mockResolvedValue({ id: 'kb-1' });
  });

  it('normalizes slash boundaries and rejects parent traversal', () => {
    expect(normalizeBindingPath('/folder\\nested/')).toBe('folder/nested');
    expect(() => normalizeBindingPath('../private')).toThrow(TRPCError);
    expect(() => normalizeBindingPath('folder/../private')).toThrow(TRPCError);
  });

  it('accepts manual frequency zero and only persists allowed deduplicated groups', async () => {
    const db = new FakeBindingDb();
    const service = new NasBindingService(db as never, 'user-1', undefined, {
      now: () => now,
      scheduleSweep: mockScheduleSweep,
    });

    const result = await service.createBinding(validInput);

    expect(result).toMatchObject({
      fileCount: 0,
      frequencyMinutes: 0,
      path: 'inbox/manual',
      status: 'pending',
    });
    expect(db.inserted[0]).toMatchObject({
      fileCount: 0,
      fileTypes: ['documents'],
      frequencyMinutes: 0,
      nextSyncAt: now,
      path: 'inbox/manual',
      status: 'pending',
    });
  });

  it('rejects unsupported groups and negative frequencies', async () => {
    const db = new FakeBindingDb();
    const service = new NasBindingService(db as never, 'user-1');

    await expect(
      service.createBinding({ ...validInput, fileTypes: ['archives' as never] }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      service.createBinding({ ...validInput, frequencyMinutes: -1 }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(db.inserted).toHaveLength(0);
  });

  it('refuses a knowledge base the caller cannot access', async () => {
    mockFindById.mockResolvedValue(undefined);
    const service = new NasBindingService(new FakeBindingDb() as never, 'user-1');

    await expect(service.createBinding(validInput)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('checks knowledge base access before a directory listing on its behalf', async () => {
    mockFindById.mockResolvedValue(undefined);
    const service = new NasBindingService(new FakeBindingDb() as never, 'user-1');

    await expect(service.assertKnowledgeBaseAccess('kb-other')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(mockFindById).toHaveBeenCalledWith('kb-other');

    mockFindById.mockResolvedValue({ id: 'kb-1' });
    await expect(service.assertKnowledgeBaseAccess('kb-1')).resolves.toBeUndefined();
  });

  it('refuses to list bindings of a knowledge base the caller cannot access', async () => {
    mockFindById.mockResolvedValue(undefined);
    const service = new NasBindingService(new FakeBindingDb() as never, 'user-1');

    await expect(service.listBindings('kb-other')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
