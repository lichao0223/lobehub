import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { nasSyncBindings } from '@/database/schemas';

import { sweepNasBindings } from './sweep';
import { NAS_SYNC_STALE_MS } from './sync';

const { mockSyncBinding } = vi.hoisted(() => ({ mockSyncBinding: vi.fn() }));

vi.mock('./sync', () => ({ NAS_SYNC_STALE_MS: 10 * 60_000, syncBinding: mockSyncBinding }));

type BindingRow = typeof nasSyncBindings.$inferSelect;
const now = new Date('2026-12-23T10:00:00.000Z');

const makeBinding = (overrides: Partial<BindingRow> = {}): BindingRow => ({
  createdAt: now,
  fileCount: 0,
  fileTypes: ['documents'],
  frequencyMinutes: 30,
  id: 'nasb_pending',
  includeSubfolders: true,
  knowledgeBaseId: 'kb-1',
  lastError: null,
  lastSyncAt: null,
  nextSyncAt: now,
  path: '',
  progress: null,
  sourceId: 'source-1',
  stats: null,
  status: 'pending',
  updatedAt: now,
  userId: 'user-1',
  workspaceId: null,
  ...overrides,
});

class FakeSweepDb {
  constructor(private readonly rows: BindingRow[]) {}

  select() {
    const staleBefore = new Date(now.getTime() - NAS_SYNC_STALE_MS);
    return {
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async (limit: number) =>
              this.rows
                .filter(
                  (row) =>
                    (['pending', 'idle', 'error'].includes(row.status) ||
                      (row.status === 'syncing' && row.updatedAt < staleBefore)) &&
                    row.nextSyncAt !== null &&
                    row.nextSyncAt <= now,
                )
                .sort(
                  (left, right) =>
                    (left.nextSyncAt?.getTime() ?? 0) - (right.nextSyncAt?.getTime() ?? 0),
                )
                .slice(0, limit),
          }),
        }),
      }),
    };
  }
}

describe('sweepNasBindings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSyncBinding.mockResolvedValue({ status: 'idle' });
  });

  it('selects due pending, idle, and error bindings while excluding paused and future rows', async () => {
    const rows = [
      makeBinding({ id: 'due-pending', nextSyncAt: new Date(now.getTime() - 60_000) }),
      makeBinding({
        id: 'future-idle',
        status: 'idle',
        nextSyncAt: new Date(now.getTime() + 60_000),
      }),
      makeBinding({ id: 'due-paused', status: 'paused' }),
      makeBinding({ id: 'due-error', status: 'error', nextSyncAt: now }),
      makeBinding({ id: 'manual-only', status: 'idle', nextSyncAt: null }),
    ];

    const result = await sweepNasBindings(new FakeSweepDb(rows) as never, { limit: 5, now });

    expect(mockSyncBinding.mock.calls.map(([, bindingId]) => bindingId)).toEqual([
      'due-pending',
      'due-error',
    ]);
    expect(result).toEqual({ failed: 0, processed: 2, synced: 2 });
  });

  it('reclaims a stale syncing row while leaving a fresh run alone', async () => {
    const rows = [
      makeBinding({
        id: 'stale-syncing',
        nextSyncAt: new Date(now.getTime() - 60_000),
        status: 'syncing',
        updatedAt: new Date(now.getTime() - NAS_SYNC_STALE_MS - 60_000),
      }),
      makeBinding({
        id: 'fresh-syncing',
        nextSyncAt: new Date(now.getTime() - 60_000),
        status: 'syncing',
        updatedAt: new Date(now.getTime() - 60_000),
      }),
    ];

    const result = await sweepNasBindings(new FakeSweepDb(rows) as never, { limit: 5, now });

    expect(mockSyncBinding.mock.calls.map(([, bindingId]) => bindingId)).toEqual(['stale-syncing']);
    expect(result).toEqual({ failed: 0, processed: 1, synced: 1 });
  });

  it('isolates one binding failure and continues the bounded sweep', async () => {
    mockSyncBinding.mockImplementation(async (_db: unknown, bindingId: string) => {
      if (bindingId === 'broken') throw new Error('SMB unavailable');
      return { status: 'idle' };
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await sweepNasBindings(
      new FakeSweepDb([
        makeBinding({ id: 'broken' }),
        makeBinding({ id: 'healthy', status: 'idle', nextSyncAt: now }),
      ]) as never,
      { now },
    );

    expect(mockSyncBinding).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ failed: 1, processed: 2, synced: 1 });
    expect(errorSpy).toHaveBeenCalledWith(
      '[nas:sweep] Binding sync failed',
      'broken',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });
});
