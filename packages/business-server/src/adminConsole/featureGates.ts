import {
  AdminConsoleModel,
  AdminConsoleSettingsModel,
  type LobeChatDatabase,
} from '@lobechat/database';
import type {
  AdminConsoleFeatureGateId,
  AdminConsoleFeatureGatesConfig,
  AdminConsoleFeatureGatesConfigUpdate,
  AdminConsoleFeatureGatesConfigView,
} from '@lobechat/types';
import {
  ADMIN_CONSOLE_ERROR,
  ADMIN_FEATURE_GATE_IDS,
  DEFAULT_ADMIN_FEATURE_GATES,
} from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { resolveUpdatedByName } from './userName';

/**
 * Feature gates (CUST-030): the deployment's entry-point switches.
 *
 * A gate hides an entry point from a normal user; it never refuses an action.
 * The rule is fixed and lives here, once, so the client payload and every
 * server-side check answer the same thing:
 *
 *   visible = gate.enabled || user.isAdmin || gate.excludeUserIds.includes(user.id)
 *
 * The config is stored in the admin console's settings row
 * (`admin_console_settings.config.featureGates`), so it needs no migration and
 * shares the CUST-008 singleton, advisory lock and optimistic lock.
 *
 * Two properties are load-bearing:
 *
 * 1. **Reads never throw.** A missing row, a hand-edited payload or a database
 *    hiccup answers "every gate open". A broken read must never hide a feature
 *    from the whole deployment.
 * 2. **The exception list never leaves the server.** `resolveFeatureGatesForUser`
 *    answers one boolean per gate for the caller; the ids of the excepted
 *    accounts are an administrator-only fact and are not part of the user
 *    payload.
 */

/** Bounds a malformed payload; the real list is far below this. */
const MAX_EXCLUDED_USERS = 500;

/** Longest user id this build will store; a real one is `user_` + 27 chars. */
const MAX_USER_ID_LENGTH = 128;

/**
 * Shapes a user id may take.
 *
 * `users.id` is `text`, and this deployment mints it as `user_` + 27 nanoid
 * chars (`define-config.ts` → `idGenerator('user', 32 - 'user_'.length)`), NOT
 * as a UUID. Validating strictly as UUID would reject every real account and
 * make the exception list impossible to fill, so the check accepts the id shapes
 * this codebase actually produces — the nanoid form and the UUID form a
 * deployment migrated from another identity provider may carry — and rejects
 * everything else. That keeps a typo from silently storing an id that matches
 * nobody.
 */
const USER_ID_PATTERNS = [
  /^user_[\dA-Za-z]{1,64}$/,
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i,
];

const isValidUserId = (id: string): boolean =>
  id.length > 0 && id.length <= MAX_USER_ID_LENGTH && USER_ID_PATTERNS.some((p) => p.test(id));

const invalidConfig = () =>
  new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_CONSOLE_ERROR.invalidFeatureGatesConfig });

const isKnownGateId = (value: string): value is AdminConsoleFeatureGateId =>
  (ADMIN_FEATURE_GATE_IDS as readonly string[]).includes(value);

/** Every gate open — the answer for a deployment that never saved the slice. */
const openGates = (): AdminConsoleFeatureGatesConfig => ({
  gates: Object.fromEntries(
    ADMIN_FEATURE_GATE_IDS.map((gateId) => [gateId, { enabled: true, excludeUserIds: [] }]),
  ) as AdminConsoleFeatureGatesConfig['gates'],
});

/**
 * Read-side normalization: unknown gate ids and malformed values are dropped,
 * never thrown.
 *
 * A gate the row does not mention is OPEN, so an upgrade that adds a gate starts
 * with it enabled and an old row keeps behaving exactly as before. The result is
 * dense — every known gate is present — which is what the client payload wants.
 */
export const normalizeFeatureGatesConfig = (raw: unknown): AdminConsoleFeatureGatesConfig => {
  const gates = openGates().gates;
  if (!raw || typeof raw !== 'object') return { gates };

  const stored = (raw as AdminConsoleFeatureGatesConfig).gates;
  if (!stored || typeof stored !== 'object') return { gates };

  for (const [gateId, gate] of Object.entries(stored)) {
    // A gate this build no longer knows is an orphan: dropped silently, the same
    // way `sanitizeLabFlags` drops a lab that was removed upstream.
    if (!isKnownGateId(gateId)) continue;
    if (!gate || typeof gate !== 'object') continue;

    const rawIds = (gate as { excludeUserIds?: unknown }).excludeUserIds;
    const ids = Array.isArray(rawIds)
      ? rawIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const enabled = (gate as { enabled?: unknown }).enabled;

    gates[gateId] = {
      enabled: typeof enabled === 'boolean' ? enabled : true,
      excludeUserIds: [...new Set(ids)],
    };
  }

  return { gates };
};

/**
 * Write-side validation.
 *
 * Unlike the read path this throws: an administrator who sends an unknown gate
 * id or a malformed id list has made a mistake the page must show, not one the
 * server should silently repair. A gate the caller omits is written back as
 * OPEN, matching the "the whole map is replaced" contract of
 * {@link AdminConsoleFeatureGatesConfigUpdate}.
 */
export const assertFeatureGatesConfig = (
  input: AdminConsoleFeatureGatesConfigUpdate,
): AdminConsoleFeatureGatesConfig => {
  const raw = input?.gates;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalidConfig();

  const gates = openGates().gates;

  for (const [gateId, gate] of Object.entries(raw)) {
    if (!isKnownGateId(gateId)) throw invalidConfig();
    if (!gate || typeof gate !== 'object') throw invalidConfig();

    const { enabled, excludeUserIds } = gate as {
      enabled?: unknown;
      excludeUserIds?: unknown;
    };

    if (typeof enabled !== 'boolean') throw invalidConfig();
    if (!Array.isArray(excludeUserIds)) throw invalidConfig();
    if (excludeUserIds.length > MAX_EXCLUDED_USERS) throw invalidConfig();

    const ids: string[] = [];
    for (const id of excludeUserIds) {
      if (typeof id !== 'string' || !isValidUserId(id)) throw invalidConfig();
      ids.push(id);
    }

    // De-duplicate instead of rejecting: the page may send the same account
    // twice after a re-add, and the stored list is a set by definition.
    gates[gateId] = { enabled, excludeUserIds: [...new Set(ids)] };
  }

  return { gates };
};

// ── read-through cache ─────────────────────────────────────────────────────
//
// Feature gates are read on every user bootstrap and every server gate, so an
// uncached resolve would add a settings lookup to each request. Five seconds
// matches the Labs resolver: in a multi-instance deployment each instance may
// serve a toggle up to 5s stale, which is the accepted bound.

const FEATURE_GATES_CACHE_TTL_MS = 5000;

interface FeatureGatesCacheEntry {
  /** Bumped by a database-less invalidation so stale entries are ignored. */
  epoch: number;
  expiresAt: number;
  value: Promise<AdminConsoleFeatureGatesConfig>;
}

/**
 * Keyed by database handle so a test's PGlite instance never reuses the app's
 * cached row. Weak so an evicted handle takes its entry with it.
 */
const featureGatesCache = new WeakMap<LobeChatDatabase, FeatureGatesCacheEntry>();
let featureGatesCacheEpoch = 0;

/**
 * Drop the cached config after a write (the admin endpoint calls this), or every
 * entry when no handle is given (tests / deploy-wide reset).
 */
export const invalidateFeatureGates = (db?: LobeChatDatabase): void => {
  if (db) {
    featureGatesCache.delete(db);
    return;
  }

  featureGatesCacheEpoch += 1;
};

/** Uncached read of the stored config, normalized for this build. Never throws. */
const loadFeatureGatesConfig = async (
  db: LobeChatDatabase,
): Promise<AdminConsoleFeatureGatesConfig> => {
  try {
    const { config } = await new AdminConsoleSettingsModel(db).getFeatureGatesConfig();

    return normalizeFeatureGatesConfig(config);
  } catch (error) {
    console.error('[FeatureGates] Failed to read the deployment feature gates:', error);
    return openGates();
  }
};

/** Hot-path read used by the gates and the user bootstrap; cached for 5s. */
export const resolveFeatureGatesConfig = async (
  db: LobeChatDatabase,
): Promise<AdminConsoleFeatureGatesConfig> => {
  const now = Date.now();
  const cached = featureGatesCache.get(db);

  if (cached && cached.epoch === featureGatesCacheEpoch && cached.expiresAt > now) {
    return cached.value;
  }

  const value = loadFeatureGatesConfig(db);
  featureGatesCache.set(db, {
    epoch: featureGatesCacheEpoch,
    expiresAt: now + FEATURE_GATES_CACHE_TTL_MS,
    value,
  });

  return value;
};

// ── admin read / write ────────────────────────────────────────────────────

/** Admin-page read: uncached, so the page always paints what the server stored. */
export const readAdminFeatureGatesConfig = async (
  db: LobeChatDatabase,
): Promise<AdminConsoleFeatureGatesConfigView> => {
  const { config, updatedAt, updatedBy } = await new AdminConsoleSettingsModel(
    db,
  ).getFeatureGatesConfig();

  return {
    ...normalizeFeatureGatesConfig(config),
    updatedAt: updatedAt?.toISOString() ?? null,
    updatedBy: await resolveUpdatedByName(db, updatedBy),
  };
};

/**
 * Admin write: validate, store, then drop the cache.
 *
 * The cache is invalidated AFTER the row is written, so a concurrent read either
 * sees the old value (and re-reads within 5s) or the new one — never a cached
 * value that outlives the write that superseded it.
 */
export const updateAdminFeatureGatesConfig = async (
  db: LobeChatDatabase,
  update: AdminConsoleFeatureGatesConfigUpdate,
  adminUserId: string,
): Promise<AdminConsoleFeatureGatesConfigView> => {
  const next = assertFeatureGatesConfig(update);

  const row = await new AdminConsoleSettingsModel(db).updateFeatureGatesConfig(next, {
    expectedUpdatedAt: update.expectedUpdatedAt ? new Date(update.expectedUpdatedAt) : undefined,
    updatedBy: adminUserId,
  });

  invalidateFeatureGates(db);

  return {
    ...next,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: await resolveUpdatedByName(db, row.updatedBy),
  };
};

// ── per-user resolution ───────────────────────────────────────────────────

/**
 * One gate as a single user sees it.
 *
 * `excepted` says whether THIS user is on the exception list. It is the only
 * thing a user payload may say about the list: the ids themselves are an
 * administrator-only fact.
 */
export interface ResolvedFeatureGate {
  enabled: boolean;
  excepted: boolean;
}

/**
 * Every gate, resolved for one user.
 *
 * Deliberately returns one object per gate and NOTHING else — no
 * `excludeUserIds`, no count, no list of ids. The client only needs "may I
 * render this entry point", and the caller's own exception state is all it may
 * learn about the list.
 *
 * A gate the config does not mention is open (see `normalizeFeatureGatesConfig`),
 * so the result is dense and the client never has to guess.
 */
export const resolveFeatureGatesForUser = async (
  db: LobeChatDatabase,
  userId: string,
): Promise<Record<AdminConsoleFeatureGateId, ResolvedFeatureGate>> => {
  const { gates } = await resolveFeatureGatesConfig(db);

  const resolved = {} as Record<AdminConsoleFeatureGateId, ResolvedFeatureGate>;

  for (const gateId of ADMIN_FEATURE_GATE_IDS) {
    const gate = gates[gateId] ?? DEFAULT_ADMIN_FEATURE_GATES.gates[gateId];

    resolved[gateId] = {
      enabled: gate?.enabled !== false,
      excepted: gate?.excludeUserIds.includes(userId) === true,
    };
  }

  return resolved;
};

/**
 * Whether a first SSO sign-in may still auto-provision an account (`ssoAutoProvision`).
 *
 * Unlike the entry-point gates this is an auth check, so it never consults the exception
 * list or the administrator bypass — an account that does not exist yet cannot be listed.
 * Reads through the same 5s cache as the rest of the resolver and fails open: a missing
 * key, a missing row or a failed read all answer "open".
 */
export const isSsoAutoProvisionEnabled = async (db: LobeChatDatabase): Promise<boolean> => {
  const { gates } = await resolveFeatureGatesConfig(db);

  return gates.ssoAutoProvision?.enabled !== false;
};

/**
 * Server-side gate check for one user.
 *
 * `true` means the entry point is available to this user: the gate is open, the
 * account is an administrator, or the account is on the exception list. Reads
 * through the same 5s cache as the user payload, so a server check and the
 * client's own decision can never disagree.
 *
 * The administrator bypass is part of the rule, not an extra: an administrator
 * who could not reach the entry point could not verify the switch either.
 */
export const isFeatureGateEnabledForUser = async (
  db: LobeChatDatabase,
  gateId: AdminConsoleFeatureGateId,
  userId: string,
): Promise<boolean> => {
  const gate = (await resolveFeatureGatesForUser(db, userId))[gateId];
  if (!gate || gate.enabled) return true;

  // Excepted accounts keep the entry point; administrators always do.
  if (gate.excepted) return true;

  try {
    // `getRole` lives on `AdminConsoleModel` (the settings model is its base),
    // and the acting user id is the one being resolved.
    return (await new AdminConsoleModel(db, userId).getRole(userId)) === 'admin';
  } catch (error) {
    // A failed role read must not hide an entry point from an administrator:
    // the gate is already closed for everyone else, so answer "visible" and log.
    console.error('[FeatureGates] Failed to read the caller role for a closed gate:', error);
    return true;
  }
};
