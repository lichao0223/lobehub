// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel, ScmIdentityTakenError } from '@/database/models/scm';
import { scmIdentities, users } from '@/database/schemas';

import { TfsClient } from '../client';
import { TfsConnectionService } from '../connection';
import { validateTfsSources } from '../source';

const db = await getTestDB();
const userId = 'tfs-connection-a';
const otherUserId = 'tfs-connection-b';
const adminUserId = 'tfs-connection-admin';
const collection = 'https://tfs.example.com/Collection';
const credentials = {
  authType: 'ntlm' as const,
  secret: 'test-only-secret',
  username: 'DOMAIN\\a',
};
const service = new TfsConnectionService(db, userId);
const other = new TfsConnectionService(db, otherUserId);
const adminService = new TfsConnectionService(db, adminUserId);

beforeEach(async () => {
  vi.stubEnv('TFS_COLLECTION_URL', collection);
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  vi.spyOn(TfsClient.prototype, 'identity').mockResolvedValue({
    id: 'verified-id',
    login: 'verified-a',
  });
  await db
    .insert(users)
    .values([{ id: userId }, { id: otherUserId }, { id: adminUserId, role: 'admin' }])
    .onConflictDoNothing();
});

afterEach(async () => {
  await db.delete(users).where(eq(users.id, userId));
  await db.delete(users).where(eq(users.id, otherUserId));
  await db.delete(users).where(eq(users.id, adminUserId));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('personal TFS connections', () => {
  it('encrypts credentials and never returns them in status', async () => {
    const status = await service.connect(credentials);
    expect(status).toMatchObject({ hasBinding: true, identity: { login: 'verified-a' } });
    expect(JSON.stringify(status)).not.toContain(credentials.secret);
    const [stored] = await db.select().from(scmIdentities).where(eq(scmIdentities.userId, userId));
    expect(stored.credentials).not.toContain(credentials.secret);
    await expect(service.credentials()).resolves.toEqual(credentials);
    await expect(other.credentials()).rejects.toThrow('TFS_NOT_CONNECTED');
  });

  it('rejects binding the verified external identity to another user', async () => {
    await service.connect(credentials);
    await expect(other.connect(credentials)).rejects.toThrow('TFS_IDENTITY_TAKEN');
    await other.disconnect();
    expect((await service.status()).hasBinding).toBe(true);
    await expect(service.credentials()).resolves.toEqual(credentials);
  });

  it('exempts administrators from identity exclusivity in both directions (CUST-023)', async () => {
    // Admin binds first: a regular user can still bind the same account, and
    // so can another admin — the admin row sits outside the partial index.
    await adminService.connect(credentials);
    const adminRow = await ScmIdentityModel.findByUser(db, 'tfs', adminUserId);
    expect(adminRow?.isAdmin).toBe(true);
    await expect(service.connect(credentials)).resolves.toMatchObject({
      identity: { login: 'verified-a' },
    });
    // Mirror case: regular user bound first, admin binds the same account.
    await adminService.disconnect();
    await db.delete(scmIdentities).where(eq(scmIdentities.userId, userId));
    await service.connect(credentials);
    await expect(adminService.connect(credentials)).resolves.toMatchObject({
      identity: { login: 'verified-a' },
    });
    // Regular exclusivity is untouched: two regular users still cannot share.
    await expect(other.connect(credentials)).rejects.toThrow('TFS_IDENTITY_TAKEN');
  });

  it('requires disconnect before switching accounts and permits updating the same account', async () => {
    await service.connect(credentials);
    await service.connect({ ...credentials, secret: 'updated-test-secret' });
    await expect(service.credentials()).resolves.toMatchObject({ secret: 'updated-test-secret' });
    vi.mocked(TfsClient.prototype.identity).mockResolvedValue({ id: 'second-id', login: 'second' });
    await expect(service.connect(credentials)).rejects.toThrow('TFS_DISCONNECT_FIRST');
    await service.disconnect();
    await expect(service.connect(credentials)).resolves.toMatchObject({
      identity: { login: 'second' },
    });
  });

  it('reports a lost insert race as the same conflict, not a raw database error', async () => {
    // Concurrent first-time binds: both callers pass the "do I already have a
    // binding" check, then one insert wins. The loser sees the unique index
    // error rather than another user's row, and must still read as taken.
    const upsert = vi
      .spyOn(ScmIdentityModel, 'upsert')
      .mockRejectedValueOnce(new ScmIdentityTakenError('belongs to another user'));

    await expect(other.connect(credentials)).rejects.toThrow('TFS_IDENTITY_TAKEN');

    upsert.mockRestore();
    await service.connect(credentials);
    await expect(other.connect(credentials)).rejects.toThrow('TFS_IDENTITY_TAKEN');
  });

  it('keeps old bindings removable after the administrator changes or removes the collection', async () => {
    await service.connect(credentials);
    vi.stubEnv('TFS_COLLECTION_URL', collection + '-new');
    await expect(service.status()).resolves.toMatchObject({ hasBinding: true, identity: null });
    await expect(service.credentials()).rejects.toThrow('TFS_NOT_CONNECTED');
    vi.stubEnv('TFS_COLLECTION_URL', '');
    await expect(service.status()).resolves.toMatchObject({ configured: false, hasBinding: true });
    await service.disconnect();
    expect((await service.status()).hasBinding).toBe(false);
  });

  it('checks each caller and does not borrow another user’s identity for a shared source', async () => {
    await service.connect(credentials);
    const resolve = vi
      .spyOn(TfsClient.prototype, 'resolveRepository')
      .mockRejectedValue(new Error('denied'));
    const sources = [{ kind: 'git', url: collection + '/Project/_git/Repository' }];
    await expect(validateTfsSources(db, otherUserId, sources)).rejects.toThrow('TFS_NOT_CONNECTED');
    expect(resolve).not.toHaveBeenCalled();
    await expect(validateTfsSources(db, userId, sources)).rejects.toThrow('denied');
    await expect(
      validateTfsSources(db, userId, [{ kind: 'git', url: 'https://other/Collection/P/_git/R' }]),
    ).rejects.toThrow('TFS_INVALID_REPOSITORY_URL');
    await expect(
      validateTfsSources(db, otherUserId, [{ kind: 'git', url: 'https://github.com/o/r' }]),
    ).resolves.toBeUndefined();
  });

  it('refuses to store credentials when encryption is not configured', async () => {
    vi.stubEnv('KEY_VAULTS_SECRET', '');
    await expect(service.connect(credentials)).rejects.toThrow('KEY_VAULTS_SECRET');
    expect(await ScmIdentityModel.findByUser(db, 'tfs', userId)).toBeNull();
  });
});
