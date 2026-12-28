import type {
  ScmDecryptedIdentity,
  ScmIdentityCredentials,
  ScmProvider,
  ScmUpsertIdentityParams,
} from '@lobechat/types';
import { and, eq, sql } from 'drizzle-orm';

import type { ScmIdentityItem } from '../../schemas';
import { scmIdentities } from '../../schemas';
import type { LobeChatDatabase } from '../../type';

interface GateKeeper {
  decrypt: (ciphertext: string) => Promise<{ plaintext: string }>;
  encrypt: (plaintext: string) => Promise<string>;
}

/**
 * A provider account is already bound to a different LobeHub user. Distinct
 * type so callers can report it without matching on the message text; the
 * message is unchanged because the GitHub install flow logs it verbatim.
 */
export class ScmIdentityTakenError extends Error {}

/**
 * CRUD for `scm_identities`: which provider account a LobeHub user is. The
 * identity is written by the install callback and read when a provider actor
 * (merger, reviewer) needs to resolve to a LobeHub user.
 */
export class ScmIdentityModel {
  static disconnect = async (db: LobeChatDatabase, provider: ScmProvider, userId: string) => {
    await db
      .delete(scmIdentities)
      .where(and(eq(scmIdentities.provider, provider), eq(scmIdentities.userId, userId)));
  };

  static findByExternalUser = async (
    db: LobeChatDatabase,
    provider: ScmProvider,
    externalUserId: string,
  ): Promise<ScmIdentityItem | null> => {
    const [row] = await db
      .select()
      .from(scmIdentities)
      .where(
        and(eq(scmIdentities.provider, provider), eq(scmIdentities.externalUserId, externalUserId)),
      )
      .limit(1);

    return row ?? null;
  };

  static findByUser = async (
    db: LobeChatDatabase,
    provider: ScmProvider,
    userId: string,
    gateKeeper?: GateKeeper,
  ): Promise<ScmDecryptedIdentity<ScmIdentityItem> | null> => {
    const [row] = await db
      .select()
      .from(scmIdentities)
      .where(and(eq(scmIdentities.provider, provider), eq(scmIdentities.userId, userId)))
      .limit(1);

    if (!row) return null;
    return decryptRow(row, gateKeeper);
  };

  /**
   * Bind a provider account to a LobeHub user. The provider account is the
   * identity: re-authorizing from the same account updates the row in place
   * (fresh token, possibly a new login after a rename). A provider account
   * already bound to a *different* regular LobeHub user is a conflict the
   * caller must surface, so the partial unique index is left to throw —
   * admin-bound rows (CUST-023) sit outside that index and never conflict
   * with a regular bind from here.
   */
  static upsert = async (
    db: LobeChatDatabase,
    params: ScmUpsertIdentityParams,
    gateKeeper?: GateKeeper,
  ): Promise<ScmIdentityItem> => {
    const encrypted =
      params.credentials === undefined
        ? undefined
        : params.credentials === null
          ? null
          : await encryptCredentials(params.credentials, gateKeeper);

    const values = {
      externalLogin: params.externalLogin,
      externalUserId: params.externalUserId,
      isAdmin: params.isAdmin ?? false,
      metadata: params.metadata ?? {},
      provider: params.provider,
      tokenExpiresAt: params.tokenExpiresAt ?? null,
      userId: params.userId,
      ...(encrypted === undefined ? {} : { credentials: encrypted }),
    };

    // The conflict target is the provider account, which is global: without
    // the guard an authorization from a second LobeHub account would rewrite
    // `userId` and hand over the stored token. Restricting the update to the
    // current owner turns that case into zero rows, which the callback
    // reports as `identity_taken`. `targetWhere` mirrors the partial index
    // predicate — without it Postgres raises "no unique or exclusion
    // constraint matching the ON CONFLICT specification" — and the owner
    // guard rides in `setWhere`: drizzle rejects the deprecated `where` once
    // `targetWhere`/`setWhere` are in play.
    const [row] = await db
      .insert(scmIdentities)
      .values(values)
      .onConflictDoUpdate({
        set: { ...values, updatedAt: new Date() },
        target: [scmIdentities.provider, scmIdentities.externalUserId],
        targetWhere: sql`not ${scmIdentities.isAdmin}`,
        setWhere: eq(scmIdentities.userId, params.userId),
      })
      .returning();

    if (!row) {
      throw new ScmIdentityTakenError(
        `scm identity ${params.provider}:${params.externalUserId} belongs to another user`,
      );
    }

    return row;
  };
}

const encryptCredentials = async (
  credentials: ScmIdentityCredentials,
  gateKeeper?: GateKeeper,
): Promise<string> => {
  const plaintext = JSON.stringify(credentials);
  return gateKeeper ? gateKeeper.encrypt(plaintext) : plaintext;
};

const decryptRow = async (
  row: ScmIdentityItem,
  gateKeeper?: GateKeeper,
): Promise<ScmDecryptedIdentity<ScmIdentityItem>> => {
  if (!row.credentials) return { ...row, credentials: null };

  const plaintext = gateKeeper
    ? (await gateKeeper.decrypt(row.credentials)).plaintext
    : row.credentials;

  try {
    return { ...row, credentials: JSON.parse(plaintext) as ScmIdentityCredentials };
  } catch {
    return { ...row, credentials: null };
  }
};
