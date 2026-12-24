import type { NasSourceWithSecret } from '@lobechat/business-server/nas/nasSources';
import { MAX_FILE_PARSE_SIZE } from '@lobechat/const';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { files, nasFileLinks, nasSyncBindings } from '@/database/schemas';
import type { NasSmbSource } from '@/server/services/nas/smb';

import { NAS_SYNC_STALE_MS, type NasSyncDeps, syncBinding } from './sync';

const { mockAddFiles, mockRemoveFiles, mockParse } = vi.hoisted(() => ({
  mockAddFiles: vi.fn(),
  mockRemoveFiles: vi.fn(),
  mockParse: vi.fn(),
}));

vi.mock('@/business/server/nas/nasSources', () => ({
  NasSourcesService: vi.fn(),
}));
vi.mock('@/database/models/knowledgeBase', () => ({
  KnowledgeBaseModel: vi.fn(function () {
    return {
      addFilesToKnowledgeBase: mockAddFiles,
      removeFilesFromKnowledgeBase: mockRemoveFiles,
    };
  }),
}));
vi.mock('@/server/services/chunk', () => ({
  ChunkService: vi.fn(function () {
    return { asyncParseFileToChunks: mockParse };
  }),
}));
const { mockUploadFromBuffer } = vi.hoisted(() => ({ mockUploadFromBuffer: vi.fn() }));

vi.mock('@/server/services/file', () => ({
  FileService: vi.fn(function () {
    return { uploadFromBuffer: mockUploadFromBuffer };
  }),
}));
vi.mock('@/server/services/nas/smb', () => ({
  downloadFile: vi.fn(),
  listDirectory: vi.fn(),
}));

const bindingId = 'nasb_test';
const sourceId = 'nass_test';
const knowledgeBaseId = 'kb_test';
const userId = 'user_test';
const workspaceId = 'ws_test';
const baseTime = new Date('2026-12-23T10:00:00.000Z');

const source: NasSourceWithSecret = {
  basePath: 'knowledge',
  host: 'nas.test',
  id: sourceId,
  name: 'Office NAS',
  password: 'secret',
  port: 445,
  protocol: 'smb3',
  share: 'office',
  username: 'nasuser',
};

type BindingRow = typeof nasSyncBindings.$inferSelect;
type LinkRow = typeof nasFileLinks.$inferSelect;

const makeBinding = (overrides: Partial<BindingRow> = {}): BindingRow => ({
  createdAt: baseTime,
  fileCount: 0,
  fileTypes: ['documents', 'pdf'],
  frequencyMinutes: 30,
  id: bindingId,
  includeSubfolders: true,
  knowledgeBaseId,
  lastError: null,
  lastSyncAt: null,
  nextSyncAt: baseTime,
  path: 'inbox',
  progress: null,
  sourceId,
  stats: null,
  status: 'pending',
  updatedAt: baseTime,
  userId,
  workspaceId,
  ...overrides,
});

const makeLink = (overrides: Partial<LinkRow> = {}): LinkRow => ({
  bindingId,
  createdAt: baseTime,
  fileHash: null,
  fileId: null,
  id: 'nasf_test',
  lastSyncedAt: baseTime,
  nasMtime: new Date('2026-12-23T09:00:00.000Z'),
  nasSize: 10,
  relativePath: 'old.md',
  skipReason: null,
  sourceId,
  status: 'synced',
  updatedAt: baseTime,
  ...overrides,
});

class FakeSyncDb {
  bindings: BindingRow[];
  files = new Map<string, Record<string, unknown>>();
  links: LinkRow[];
  activeBindingId: string;

  constructor(binding: BindingRow, links: LinkRow[] = []) {
    this.bindings = [binding];
    this.links = links;
    this.activeBindingId = binding.id;
  }

  private rowsFor(table: unknown, selection: unknown): unknown[] {
    if (table === nasSyncBindings) return this.bindings;
    if (table === nasFileLinks) {
      if (selection && typeof selection === 'object') return this.links.map(({ id }) => ({ id }));
      return this.links;
    }
    return [];
  }

  select(selection?: unknown) {
    return {
      from: (table: unknown) => {
        const rows = this.rowsFor(table, selection);
        return {
          where: () => {
            const query = Promise.resolve(rows);
            return Object.assign(query, {
              limit: async () => rows.slice(0, 1),
            });
          },
          limit: async () => rows.slice(0, 1),
        };
      },
    };
  }

  update(table: unknown) {
    return {
      set: (values: Record<string, unknown>) => {
        const apply = () => {
          if (table === nasSyncBindings) {
            const binding = this.bindings.find(({ id }) => id === this.activeBindingId);
            if (!binding) return [];
            if (values.status === 'syncing' && binding.status === 'syncing') {
              const claimedAt = values.updatedAt as Date;
              const staleBefore = new Date(claimedAt.getTime() - NAS_SYNC_STALE_MS);
              if (binding.updatedAt >= staleBefore) return [];
            }
            Object.assign(binding, values);
            return [binding];
          }
          if (table === nasFileLinks) {
            this.links.forEach((link) => Object.assign(link, values));
            return this.links;
          }
          if (table === files) {
            this.files.forEach((file) => Object.assign(file, values));
            return [...this.files.values()];
          }
          return [];
        };
        const execute = Promise.resolve().then(apply);
        return {
          where: () =>
            Object.assign(execute, {
              returning: async () => execute,
            }),
        };
      },
    };
  }

  insert(table: unknown) {
    return {
      values: (value: Record<string, unknown>) => {
        const payload = value as Partial<LinkRow>;
        const upsert = (set: Record<string, unknown> = {}) => {
          if (table === nasFileLinks) {
            const existing = this.links.find(
              (link) =>
                link.bindingId === payload.bindingId && link.relativePath === payload.relativePath,
            );
            if (existing) Object.assign(existing, set);
            else this.links.push({ ...makeLink(), ...payload } as LinkRow);
          }
        };
        return {
          onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
            upsert(set);
            return Promise.resolve();
          },
          returning: async () => [],
        };
      },
    };
  }

  delete(table: unknown) {
    return {
      where: () => {
        if (table === nasFileLinks) this.links = [];
        return Promise.resolve();
      },
    };
  }
}

const listEntries =
  (
    ...entries: Array<{
      isDir?: boolean;
      mtime?: string;
      name: string;
      path: string;
      size?: number;
    }>
  ) =>
  async () =>
    entries.map((entry) => ({ isDir: false, ...entry }));

const makeDeps = (
  db: FakeSyncDb,
  entries: Parameters<typeof listEntries>,
  content = Buffer.from('hello'),
): {
  deps: NasSyncDeps;
  downloads: string[];
  parses: string[];
  uploads: Buffer[];
} => {
  const downloads: string[] = [];
  const uploads: Buffer[] = [];
  const parses: string[] = [];
  let uploadIndex = 0;

  return {
    downloads,
    uploads,
    parses,
    deps: {
      getSource: async () => source,
      listDirectory: listEntries(...entries),
      downloadFile: async (_source: NasSmbSource, path: string, _options: { maxBytes: number }) => {
        downloads.push(path);
        return content;
      },
      upload: async ({ bytes }: { bytes: Buffer }) => {
        uploads.push(bytes);
        uploadIndex++;
        const fileId = `file_new_${uploadIndex}`;
        db.files.set(fileId, { id: fileId, isDeleted: false });
        return { fileId };
      },
      parse: async (fileId: string) => {
        parses.push(fileId);
      },
      now: () => new Date(baseTime),
    },
  };
};

describe('syncBinding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddFiles.mockResolvedValue(undefined);
    mockRemoveFiles.mockResolvedValue(undefined);
    mockParse.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('imports a new file, links it to the knowledge base, and parses it', async () => {
    const db = new FakeSyncDb(makeBinding());
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: 'guide.md',
        path: 'knowledge/inbox/guide.md',
        size: 5,
      },
    ]);

    const result = await syncBinding(db as never, bindingId, fixture.deps);

    expect(result?.stats).toMatchObject({
      added: 1,
      failed: 0,
      removed: 0,
      skipped: 0,
      updated: 0,
    });
    expect(fixture.downloads).toEqual(['knowledge/inbox/guide.md']);
    expect(fixture.uploads).toHaveLength(1);
    expect(fixture.parses).toEqual(['file_new_1']);
    expect(mockAddFiles).toHaveBeenCalledWith(knowledgeBaseId, ['file_new_1']);
    expect(db.links[0]).toMatchObject({
      fileId: 'file_new_1',
      relativePath: 'guide.md',
      status: 'synced',
    });
    expect(db.bindings[0]).toMatchObject({ fileCount: 1, status: 'idle', progress: null });
  });

  it('does not download when NAS mtime and size are unchanged', async () => {
    const db = new FakeSyncDb(makeBinding({ status: 'idle' }), [
      makeLink({
        fileHash: 'hash-known',
        fileId: 'file_existing',
        nasMtime: new Date('2026-12-23T09:30:00.000Z'),
        nasSize: 5,
        relativePath: 'guide.md',
      }),
    ]);
    db.files.set('file_existing', { id: 'file_existing', isDeleted: false });
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: 'guide.md',
        path: 'knowledge/inbox/guide.md',
        size: 5,
      },
    ]);

    await syncBinding(db as never, bindingId, fixture.deps);

    expect(fixture.downloads).toHaveLength(0);
    expect(fixture.uploads).toHaveLength(0);
    expect(mockAddFiles).not.toHaveBeenCalled();
  });

  it('keeps the NAS file name (Chinese included) on the created file row', async () => {
    const db = new FakeSyncDb(makeBinding());
    mockUploadFromBuffer.mockImplementation(async () => {
      db.files.set('file_uploaded', { id: 'file_uploaded', isDeleted: false });
      return { fileId: 'file_uploaded', key: 'nas/key', url: 'http://x/key' };
    });
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: '报销流程说明.md',
        path: 'knowledge/inbox/报销流程说明.md',
        size: 5,
      },
    ]);

    await syncBinding(db as never, bindingId, { ...fixture.deps, upload: undefined });

    expect(mockUploadFromBuffer).toHaveBeenCalledTimes(1);
    expect(mockUploadFromBuffer.mock.calls[0][4]).toMatchObject({
      name: '报销流程说明.md',
      source: 'nas',
    });
  });

  it('skips files larger than 64 MiB before download or upload', async () => {
    const db = new FakeSyncDb(makeBinding());
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: 'large.pdf',
        path: 'knowledge/inbox/large.pdf',
        size: MAX_FILE_PARSE_SIZE + 1,
      },
    ]);

    const result = await syncBinding(db as never, bindingId, fixture.deps);

    expect(result?.stats).toMatchObject({ skipped: 1, added: 0, failed: 0 });
    expect(result?.stats.skippedFiles).toEqual([
      { path: 'large.pdf', reason: 'too_large', size: MAX_FILE_PARSE_SIZE + 1 },
    ]);
    expect(fixture.downloads).toHaveLength(0);
    expect(fixture.uploads).toHaveLength(0);
    expect(db.links[0]).toMatchObject({ fileId: null, skipReason: 'too_large', status: 'skipped' });
  });

  it('updates metadata without re-uploading when the content hash is unchanged', async () => {
    const db = new FakeSyncDb(makeBinding({ status: 'idle' }), [
      makeLink({
        fileHash: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
        fileId: 'file_existing',
        nasMtime: new Date('2026-12-23T09:00:00.000Z'),
        nasSize: 5,
        relativePath: 'guide.md',
      }),
    ]);
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:45:00.000Z',
        name: 'guide.md',
        path: 'knowledge/inbox/guide.md',
        size: 99,
      },
    ]);

    await syncBinding(db as never, bindingId, fixture.deps);

    expect(fixture.downloads).toHaveLength(1);
    expect(fixture.uploads).toHaveLength(0);
    expect(db.links[0]).toMatchObject({
      fileId: 'file_existing',
      nasMtime: new Date('2026-12-23T09:45:00.000Z'),
      nasSize: 99,
      status: 'synced',
    });
  });

  it('replaces a changed file and soft deletes the old file', async () => {
    const db = new FakeSyncDb(makeBinding({ status: 'idle' }), [
      makeLink({
        fileHash: 'old-hash',
        fileId: 'file_old',
        relativePath: 'guide.md',
      }),
    ]);
    db.files.set('file_old', { id: 'file_old', isDeleted: false });
    const fixture = makeDeps(
      db,
      [
        {
          mtime: '2026-12-23T09:30:00.000Z',
          name: 'guide.md',
          path: 'knowledge/inbox/guide.md',
          size: 5,
        },
      ],
      Buffer.from('changed'),
    );

    await syncBinding(db as never, bindingId, fixture.deps);

    expect(fixture.uploads).toHaveLength(1);
    expect(mockRemoveFiles).toHaveBeenCalledWith(knowledgeBaseId, ['file_old']);
    expect(db.files.get('file_old')).toMatchObject({ deletedAt: baseTime, isDeleted: true });
    expect(db.links[0]).toMatchObject({ fileId: 'file_new_1', status: 'synced' });
  });

  it('removes deleted NAS files from the knowledge base and soft deletes the local row', async () => {
    const db = new FakeSyncDb(makeBinding({ status: 'idle' }), [
      makeLink({ fileId: 'file_gone', relativePath: 'gone.md' }),
    ]);
    db.files.set('file_gone', { id: 'file_gone', isDeleted: false });
    const fixture = makeDeps(db, []);

    const result = await syncBinding(db as never, bindingId, fixture.deps);

    expect(result?.stats.removed).toBe(1);
    expect(mockRemoveFiles).toHaveBeenCalledWith(knowledgeBaseId, ['file_gone']);
    expect(db.files.get('file_gone')).toMatchObject({ deletedAt: baseTime, isDeleted: true });
    expect(db.links[0]).toMatchObject({ fileId: null, status: 'removed' });
  });

  it('keeps existing links and files unchanged when directory scanning fails', async () => {
    const existing = makeLink({ fileId: 'file_existing' });
    const db = new FakeSyncDb(makeBinding({ status: 'idle' }), [existing]);
    db.files.set('file_existing', { id: 'file_existing', isDeleted: false });
    const scanError = Object.assign(new Error('NT_STATUS_LOGON_FAILURE'), {
      rawError: 'NT_STATUS_LOGON_FAILURE',
    });

    const result = await syncBinding(db as never, bindingId, {
      getSource: async () => source,
      listDirectory: async () => {
        throw scanError;
      },
      now: () => baseTime,
    });

    expect(result?.status).toBe('error');
    expect(db.bindings[0]).toMatchObject({ lastError: 'NT_STATUS_LOGON_FAILURE', status: 'error' });
    expect(db.links).toEqual([existing]);
    expect(db.files.get('file_existing')).toEqual({ id: 'file_existing', isDeleted: false });
  });

  it('is idempotent on the second run and reports numeric stats', async () => {
    const db = new FakeSyncDb(makeBinding());
    const fixture = makeDeps(db, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: 'guide.md',
        path: 'knowledge/inbox/guide.md',
        size: 5,
      },
    ]);

    const first = await syncBinding(db as never, bindingId, fixture.deps);
    const second = await syncBinding(db as never, bindingId, fixture.deps);

    expect(first?.stats).toMatchObject({ added: 1, failed: 0, removed: 0, skipped: 0, updated: 0 });
    expect(second?.stats).toMatchObject({
      added: 0,
      failed: 0,
      removed: 0,
      skipped: 0,
      updated: 0,
    });
    expect(typeof second?.stats.durationMs).toBe('number');
    expect(typeof second?.stats.finishedAt).toBe('string');
    expect(fixture.downloads).toHaveLength(1);
    expect(fixture.uploads).toHaveLength(1);
    expect(fixture.parses).toEqual(['file_new_1']);
  });

  it('skips while a fresh sync is running and reclaims a stale syncing row', async () => {
    const freshDb = new FakeSyncDb(makeBinding({ status: 'syncing', updatedAt: baseTime }));
    const fresh = await syncBinding(freshDb as never, bindingId, makeDeps(freshDb, []).deps);

    expect(fresh?.status).toBe('skipped');
    expect(freshDb.bindings[0]).toMatchObject({ status: 'syncing' });

    const staleDb = new FakeSyncDb(
      makeBinding({
        status: 'syncing',
        updatedAt: new Date(baseTime.getTime() - NAS_SYNC_STALE_MS - 60_000),
      }),
    );
    const fixture = makeDeps(staleDb, [
      {
        mtime: '2026-12-23T09:30:00.000Z',
        name: 'guide.md',
        path: 'knowledge/inbox/guide.md',
        size: 5,
      },
    ]);

    const reclaimed = await syncBinding(staleDb as never, bindingId, fixture.deps);

    expect(reclaimed?.status).toBe('idle');
    expect(reclaimed?.stats).toMatchObject({ added: 1 });
    expect(staleDb.bindings[0]).toMatchObject({ fileCount: 1, status: 'idle' });
  });
});
