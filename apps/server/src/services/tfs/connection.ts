import { createHash } from 'node:crypto';

import type { TfsCredentials } from '@lobechat/types';
import { normalizeTfsCollection } from '@lobechat/utils/tfs';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';

import { isAdminRole } from '@/business/server/adminConsole/permissions';
import { ScmIdentityModel, ScmIdentityTakenError } from '@/database/models/scm';
import { users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import { TfsClient } from './client';

export const tfsCollection = () =>
  process.env.TFS_COLLECTION_URL ? normalizeTfsCollection(process.env.TFS_COLLECTION_URL) : null;

/** Personal identity only: workspace membership never grants another person's TFS credential. */
export class TfsConnectionService {
  constructor(
    private db: LobeChatDatabase,
    private userId: string,
  ) {}

  /** CUST-023: administrators bind outside the one-account-one-user exclusivity. */
  private async isAdmin() {
    const [row] = await this.db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, this.userId))
      .limit(1);
    return isAdminRole(row?.role);
  }

  async status() {
    const collectionUrl = tfsCollection();
    const identity = await ScmIdentityModel.findByUser(this.db, 'tfs', this.userId);
    return {
      collectionUrl,
      configured: Boolean(collectionUrl),
      hasBinding: Boolean(identity),
      identity:
        identity && identity.metadata.collectionUrl === collectionUrl
          ? { login: identity.externalLogin, updatedAt: identity.updatedAt.toISOString() }
          : null,
    };
  }

  async connect(credentials: TfsCredentials) {
    const collection = this.requireCollection();
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    const client = new TfsClient(collection, credentials);
    const identity = await client.identity();
    const externalUserId = `${createHash('sha256').update(collection).digest('hex').slice(0, 32)}:${identity.id}`;
    const [existing, admin] = await Promise.all([
      ScmIdentityModel.findByUser(this.db, 'tfs', this.userId),
      this.isAdmin(),
    ]);
    if (existing && existing.externalUserId !== externalUserId)
      throw new TRPCError({ code: 'CONFLICT', message: 'TFS_DISCONNECT_FIRST' });
    try {
      await ScmIdentityModel.upsert(
        this.db,
        {
          provider: 'tfs',
          userId: this.userId,
          externalUserId,
          externalLogin: identity.login,
          credentials: { accessToken: '', tfs: credentials },
          metadata: { collectionUrl: collection },
          isAdmin: admin,
        },
        gateKeeper,
      );
    } catch (error) {
      // The partial unique index is what actually enforces regular-user
      // exclusivity: a lost race (the other request's row landed between the
      // lookup above and this upsert) arrives with no owner to find. Admins
      // (CUST-023) sit outside the index entirely, so neither shape applies
      // to them — a taken regular row only blocks regular callers.
      if (error instanceof ScmIdentityTakenError) {
        if (admin) throw error;
        throw new TRPCError({ code: 'CONFLICT', message: 'TFS_IDENTITY_TAKEN' });
      }

      const owner = await ScmIdentityModel.findByExternalUser(this.db, 'tfs', externalUserId);
      if (owner && owner.userId !== this.userId && !owner.isAdmin && !admin)
        throw new TRPCError({ code: 'CONFLICT', message: 'TFS_IDENTITY_TAKEN' });
      throw error;
    }
    return this.status();
  }

  async disconnect() {
    await ScmIdentityModel.disconnect(this.db, 'tfs', this.userId);
  }

  async credentials() {
    const collection = this.requireCollection();
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    const identity = await ScmIdentityModel.findByUser(this.db, 'tfs', this.userId, gateKeeper);
    if (!identity?.credentials?.tfs || identity.metadata.collectionUrl !== collection)
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'TFS_NOT_CONNECTED' });
    return identity.credentials.tfs;
  }

  async client() {
    const collection = this.requireCollection();
    return new TfsClient(collection, await this.credentials());
  }

  private requireCollection() {
    const collection = tfsCollection();
    if (!collection)
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'TFS_NOT_CONFIGURED' });
    return collection;
  }
}
