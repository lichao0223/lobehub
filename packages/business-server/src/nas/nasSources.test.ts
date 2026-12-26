// @vitest-environment node
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { knowledgeBases, nasSources, nasSyncBindings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { NasSourcesService, type SecretEncryptor } from './nasSources';

const db: LobeChatDatabase = await getTestDB();
const actor = 'nas-admin-test';
const sourceId = 'nas-source-test';

const gatekeeper: SecretEncryptor = {
  decrypt: vi.fn(async (ciphertext: string) => ({
    plaintext: `plain:${ciphertext}`,
    wasAuthentic: true,
  })),
  encrypt: vi.fn(async (plaintext: string) => `cipher:${plaintext}`),
};

const input = {
  basePath: 'knowledge',
  host: '127.0.0.1',
  name: 'Office NAS',
  password: 'naspass',
  port: 1445,
  protocol: 'auto' as const,
  share: 'office',
  username: 'nasuser',
};

const cleanup = async () => {
  await db.delete(nasSources).where(eq(nasSources.createdBy, actor));
  await db
    .delete(knowledgeBases)
    .where(inArray(knowledgeBases.id, ['nas-kb-test', 'nas-kb-test-2']));
  await db.delete(users).where(eq(users.id, actor));
};

beforeEach(async () => {
  await cleanup();
  await db.insert(users).values({ id: actor }).onConflictDoNothing();
});
afterEach(cleanup);
afterAll(async () => {
  await cleanup();
});

const service = (options = {}) => new NasSourcesService(db, actor, { gatekeeper, ...options });

describe('NAS source CRUD', () => {
  it('encrypts credentials and never returns the password', async () => {
    const view = await service().createSource({ ...input, id: undefined } as typeof input);

    expect(view).toMatchObject({
      name: 'Office NAS',
      credentialConfigured: true,
      status: 'untested',
    });
    expect(view).not.toHaveProperty('password');
    expect(
      (await db.select().from(nasSources).where(eq(nasSources.id, view.id)))[0].passwordCipher,
    ).toBe('cipher:naspass');
  });

  it('keeps a password when an edit omits it and resets status on connection changes', async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'cipher:old',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });

    const view = await service().updateSource(sourceId, {
      basePath: input.basePath,
      host: 'nas.internal',
      name: input.name,
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });
    expect(view.status).toBe('untested');
    expect(view.lastError).toBeNull();
    expect(
      (await db.select().from(nasSources).where(eq(nasSources.id, sourceId)))[0].passwordCipher,
    ).toBe('cipher:old');
  });
});

describe('connection and directory operations', () => {
  it('tests a saved source with the decrypted secret and writes the outcome', async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'naspass',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });
    const testConnection = vi.fn().mockResolvedValue({ durationMs: 4, ok: true, directories: [] });

    const result = await service({ testConnection });
    const output = await result.testConnection({ id: sourceId });

    expect(output.ok).toBe(true);
    expect(testConnection).toHaveBeenCalledWith(
      expect.objectContaining({ password: 'plain:naspass' }),
    );
    expect((await db.select().from(nasSources).where(eq(nasSources.id, sourceId)))[0].status).toBe(
      'ok',
    );
  });

  it('lists delete impact by binding and knowledge base', async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'cipher',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });
    await db.insert(knowledgeBases).values({ id: 'nas-kb-test', name: 'NAS KB', userId: actor });
    await db.insert(nasSyncBindings).values({
      id: 'nas-binding-test',
      knowledgeBaseId: 'nas-kb-test',
      sourceId,
      userId: actor,
      path: 'knowledge',
      fileCount: 3,
    });

    await expect(service().getDeleteImpact(sourceId)).resolves.toMatchObject({
      sourceName: 'Office NAS',
      bindings: [{ knowledgeBaseId: 'nas-kb-test', knowledgeBaseName: 'NAS KB', fileCount: 3 }],
    });
  });
});

describe('source list sync summary', () => {
  it('reports the latest completed binding sync on each source row', async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'cipher',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });
    await db.insert(knowledgeBases).values({ id: 'nas-kb-test', name: 'NAS KB', userId: actor });
    await db
      .insert(knowledgeBases)
      .values({ id: 'nas-kb-test-2', name: 'NAS KB 2', userId: actor });
    await db.insert(nasSyncBindings).values([
      {
        id: 'nas-binding-old',
        knowledgeBaseId: 'nas-kb-test',
        lastSyncAt: new Date('2026-12-15T00:00:00.000Z'),
        sourceId,
        stats: { added: 1, failed: 0, removed: 0, skipped: 0, updated: 0 },
        userId: actor,
      },
      {
        id: 'nas-binding-new',
        knowledgeBaseId: 'nas-kb-test-2',
        lastSyncAt: new Date('2026-12-16T00:00:00.000Z'),
        sourceId,
        stats: { added: 12, failed: 0, removed: 1, skipped: 1, updated: 3 },
        userId: actor,
      },
      {
        id: 'nas-binding-pending',
        knowledgeBaseId: 'nas-kb-test',
        lastSyncAt: null,
        sourceId,
        userId: actor,
      },
    ]);

    const [view] = await service().listSources();

    expect(view).toMatchObject({
      added: 12,
      lastSyncAt: '2026-12-16T00:00:00.000Z',
      removed: 1,
      updated: 3,
    });
  });

  it('omits sync fields for a source that has never synced', async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'cipher',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });

    const [view] = await service().listSources();

    expect(view.lastSyncAt).toBeUndefined();
    expect(view.added).toBeUndefined();
  });
});

describe('validation', () => {
  it('rejects unsafe hosts and invalid ports', async () => {
    await expect(service().createSource({ ...input, host: 'https://evil' })).rejects.toThrow();
    await expect(service().createSource({ ...input, port: 0 })).rejects.toThrow();
    await expect(service().createSource({ ...input, password: '' })).rejects.toThrow();
  });
});

describe('binding directory listing confinement', () => {
  const seedSource = async () => {
    await db.insert(nasSources).values({
      basePath: input.basePath,
      createdBy: actor,
      host: input.host,
      id: sourceId,
      name: input.name,
      passwordCipher: 'cipher-secret',
      port: input.port,
      protocol: input.protocol,
      share: input.share,
      username: input.username,
    });
  };

  it('resolves an empty or base request to the source base directory', async () => {
    await seedSource();
    const listDirectory = vi
      .fn()
      .mockResolvedValue([{ isDir: true, name: '报销流程', path: 'knowledge/报销流程' }]);

    await service({ listDirectory }).listDirectories({ sourceId, withinBasePath: true });
    expect(listDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ basePath: 'knowledge' }),
      'knowledge',
    );

    await service({ listDirectory }).listDirectories({
      path: 'knowledge',
      sourceId,
      withinBasePath: true,
    });
    expect(listDirectory).toHaveBeenLastCalledWith(expect.anything(), 'knowledge');
  });

  it('allows a subdirectory inside the source base path', async () => {
    await seedSource();
    const listDirectory = vi.fn().mockResolvedValue([]);

    await service({ listDirectory }).listDirectories({
      path: 'knowledge/报销流程',
      sourceId,
      withinBasePath: true,
    });

    expect(listDirectory).toHaveBeenLastCalledWith(expect.anything(), 'knowledge/报销流程');
  });

  it('rejects a path outside the source base directory and any parent traversal', async () => {
    await seedSource();
    const listDirectory = vi.fn().mockResolvedValue([]);
    const svc = service({ listDirectory });

    for (const path of ['other', 'knowledgeX', 'knowledge/../other', '..', 'knowledge/..']) {
      await expect(
        svc.listDirectories({ path, sourceId, withinBasePath: true }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(listDirectory).not.toHaveBeenCalled();
  });

  it('leaves the admin browse unrestricted when withinBasePath is not set', async () => {
    await seedSource();
    const listDirectory = vi.fn().mockResolvedValue([]);

    await service({ listDirectory }).listDirectories({ path: 'other', sourceId });

    expect(listDirectory).toHaveBeenLastCalledWith(expect.anything(), 'other');
  });
});
