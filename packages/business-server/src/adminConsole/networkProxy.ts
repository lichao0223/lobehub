import { AdminConsoleSettingsModel, type LobeChatDatabase } from '@lobechat/database';
import type {
  AdminConsoleNetworkProxyConfig,
  AdminConsoleNetworkProxyConfigUpdate,
  AdminConsoleNetworkProxyConfigView,
  AdminConsoleNetworkProxyCredential,
  AdminConsoleNetworkProxyReadResult,
  AdminConsoleNetworkProxyTestInput,
  AdminConsoleNetworkProxyTestResult,
} from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR, ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY } from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import { probeGitHubThroughProxy } from './networkProxyProbe';
import {
  buildProxyUrl,
  GITHUB_PROXY_HOST,
  isNoProxyHost,
  isValidProxyHost,
  isValidProxyPort,
} from './networkProxyUrl';
import { resolveUpdatedByName } from './userName';

/**
 * The deployment's one git exit (CUST-026).
 *
 * Every git operation that talks to GitHub — clone, fetch, pull, push,
 * submodule, ls-remote — is meant to leave through this proxy, so the config
 * lives once, per deployment, in the admin console's settings row
 * (`admin_console_settings.config.networkProxy`) and nowhere else.
 *
 * Two rules shape this module:
 *
 * 1. **The credential never comes back out.** The read path returns a view with
 *    `credentialConfigured` and nothing else; the plaintext exists only inside
 *    `resolveGitProxy()`, which no RPC exposes. The password is stored as
 *    AES-256-GCM ciphertext from the same KeyVaults gatekeeper the model
 *    service uses, so `KEY_VAULTS_SECRET` remains the single key to rotate.
 * 2. **It must not go near `EnvironmentConfiguration`.** That object is stored
 *    in plain text, copied into every instance snapshot, and hashed into the
 *    environment digest, so a password there would be in the database, in every
 *    copy of it, and would invalidate every environment on each rotation.
 *
 * A failed probe never blocks a save: a proxy is often only reachable from a
 * VPN while git itself runs on an execution plane that can reach it.
 */

/** Structural subset of the gatekeeper used here; keeps tests free of Env setup. */
export interface SecretEncryptor {
  decrypt: (ciphertext: string) => Promise<{ plaintext: string; wasAuthentic: boolean }>;
  encrypt: (plaintext: string) => Promise<string>;
}

export interface AdminConsoleNetworkProxyServiceOptions {
  /** Test seam: defaults to the repo KeyVaultsGateKeeper backed by `KEY_VAULTS_SECRET`. */
  gatekeeper?: SecretEncryptor;
  /** Test seam for deterministic timestamps. */
  now?: () => Date;
  /** Test seam for the connectivity probe. */
  probe?: typeof probeGitHubThroughProxy;
}

/** Process-local read window for the injection path, matching the model service. */
export const GIT_PROXY_CACHE_TTL_MS = 5_000;

const MAX_HOST_LENGTH = 253;
const MAX_NO_PROXY_LENGTH = 1024;
const MAX_USERNAME_LENGTH = 128;
const MAX_PASSWORD_LENGTH = 1024;

const invalidAddress = () =>
  new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_CONSOLE_ERROR.invalidNetworkProxyAddress });

const invalidCredential = () =>
  new TRPCError({
    code: 'BAD_REQUEST',
    message: ADMIN_CONSOLE_ERROR.invalidNetworkProxyCredential,
  });

/** What the injection points receive. `proxyUrl` carries the password. */
export interface ResolvedGitProxy {
  /** Comma-separated `NO_PROXY` value git should receive. */
  noProxy: string;
  /** `protocol://user:pass@host:port`, already percent-encoded. */
  proxyUrl: string;
}

const DEFAULT_CONFIG: AdminConsoleNetworkProxyConfigView = {
  credentialConfigured: false,
  credentialUpdatedAt: null,
  enabled: false,
  host: '',
  noProxy: ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY,
  port: 0,
  protocol: 'socks5h',
  updatedAt: null,
  updatedBy: null,
};

/**
 * Stored → read shape.
 *
 * The single producer of the admin-facing type, and it copies exactly the
 * fields listed: the ciphertext is read to decide `credentialConfigured` and
 * then dropped. A new field has to be added here on purpose, which is what
 * keeps a password from being added to a response by accident.
 */
export const toNetworkProxyView = (
  stored: AdminConsoleNetworkProxyConfig | undefined,
  row: { updatedAt: Date; updatedBy: string } | undefined,
): AdminConsoleNetworkProxyConfigView => {
  if (!stored) {
    return { ...DEFAULT_CONFIG, updatedAt: null, updatedBy: null };
  }

  return {
    credentialConfigured: Boolean(stored.credential?.ciphertext),
    credentialUpdatedAt: stored.credential?.updatedAt ?? null,
    enabled: stored.enabled === true,
    host: stored.host ?? '',
    noProxy: stored.noProxy ?? ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY,
    port: stored.port ?? 0,
    protocol: stored.protocol ?? 'socks5h',
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    updatedBy: row?.updatedBy ?? null,
  };
};

/** Read-side normalisation: a hand-edited row must not crash the page. */
export const normalizeStoredProxy = (
  raw: AdminConsoleNetworkProxyConfig | undefined,
): AdminConsoleNetworkProxyConfig | undefined => {
  if (!raw) return undefined;

  return {
    credential:
      raw.credential && typeof raw.credential.ciphertext === 'string' ? raw.credential : null,
    enabled: raw.enabled === true,
    host: typeof raw.host === 'string' ? raw.host : '',
    noProxy: typeof raw.noProxy === 'string' ? raw.noProxy : ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY,
    port: typeof raw.port === 'number' ? raw.port : 0,
    protocol: raw.protocol ?? 'socks5h',
  };
};

const validateAddress = (input: {
  host: string;
  port: number;
  protocol: AdminConsoleNetworkProxyConfigUpdate['protocol'];
}) => {
  const host = input.host.trim();
  if (!host || host.length > MAX_HOST_LENGTH || !isValidProxyHost(host)) throw invalidAddress();
  if (!isValidProxyPort(input.port)) throw invalidAddress();

  return { ...input, host };
};

const validateNoProxy = (value: string | undefined): string => {
  const raw = (value ?? ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY).trim();
  if (raw.length > MAX_NO_PROXY_LENGTH) throw invalidAddress();

  return raw.length > 0 ? raw : ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY;
};

/**
 * Credential pair. Both halves travel together because they are stored as one
 * secret: a username without a password cannot be verified against the proxy
 * anyway, and keeping them apart would let a "username-only" save silently
 * break an existing login.
 */
const validateCredential = (
  input: Pick<AdminConsoleNetworkProxyConfigUpdate, 'password' | 'username'>,
) => {
  const username = input.username?.trim() ?? '';
  const password = input.password ?? '';

  if (!username && !password) return undefined;
  if (!username || !password) throw invalidCredential();
  if (username.length > MAX_USERNAME_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw invalidCredential();
  }

  return { password, username };
};

export class AdminConsoleNetworkProxyService {
  private readonly model: AdminConsoleSettingsModel;
  private readonly now: () => Date;
  private readonly probe: typeof probeGitHubThroughProxy;
  private gatekeeper?: SecretEncryptor;

  constructor(
    private readonly db: LobeChatDatabase,
    private readonly actingUserId: string,
    options: AdminConsoleNetworkProxyServiceOptions = {},
  ) {
    this.model = new AdminConsoleSettingsModel(db);
    this.now = options.now ?? (() => new Date());
    this.probe = options.probe ?? probeGitHubThroughProxy;
    this.gatekeeper = options.gatekeeper;
  }

  /** Never contains a password, a username, or ciphertext. */
  getConfig = async (): Promise<AdminConsoleNetworkProxyReadResult> => {
    const row = await this.model.getSettings();

    return {
      config: await this.toView(normalizeStoredProxy(row?.config?.networkProxy), row),
    };
  };

  /**
   * Save. `password` is plaintext on the wire, encrypted here, and echoed
   * nowhere; omitting it keeps the stored pair and `clearCredential` drops it.
   */
  updateConfig = async (
    input: AdminConsoleNetworkProxyConfigUpdate,
  ): Promise<AdminConsoleNetworkProxyReadResult> => {
    const current = await this.model.getSettings();
    const currentProxy = normalizeStoredProxy(current?.config?.networkProxy);

    const address = validateAddress(input);
    const noProxy = validateNoProxy(input.noProxy);

    let credential: AdminConsoleNetworkProxyCredential | null;
    if (input.clearCredential) {
      credential = null;
    } else {
      const pair = validateCredential(input);
      credential = pair ? await this.encryptCredential(pair) : (currentProxy?.credential ?? null);
    }

    const next: AdminConsoleNetworkProxyConfig = {
      credential,
      enabled: input.enabled === true,
      host: address.host,
      noProxy,
      port: input.port,
      protocol: input.protocol,
    };

    const expectedUpdatedAt =
      input.expectedUpdatedAt === undefined ? undefined : new Date(input.expectedUpdatedAt);

    const row = await this.model.updateSettingsConfig(
      { networkProxy: next },
      this.actingUserId,
      expectedUpdatedAt,
    );

    invalidateGitProxyCache();

    return {
      config: await this.toView(normalizeStoredProxy(row.config.networkProxy), row),
    };
  };

  /**
   * One real probe through the proxy, using the stored config overlaid with
   * whatever the unsaved form carries.
   *
   * Saves nothing: the panel's "test" button must not write, and a test taken
   * before a save has to describe the values on screen.
   */
  testConnection = async (
    input: AdminConsoleNetworkProxyTestInput = {},
  ): Promise<AdminConsoleNetworkProxyTestResult> => {
    const row = await this.model.getSettings();
    const stored = normalizeStoredProxy(row?.config?.networkProxy);

    const host = (input.host ?? stored?.host ?? '').trim();
    const port = input.port ?? stored?.port ?? 0;
    const protocol = input.protocol ?? stored?.protocol ?? 'socks5h';

    if (!host || !isValidProxyHost(host) || !isValidProxyPort(port)) {
      return { error: 'Enter a host and a port between 1 and 65535.', latencyMs: 0, ok: false };
    }

    // A password typed into the form wins over the stored one; a username
    // without a password can only mean "use the saved secret".
    const typedPair = input.password
      ? { password: input.password, username: input.username?.trim() ?? '' }
      : undefined;
    const savedPair = stored?.credential
      ? await this.decryptCredential(stored.credential).catch(() => undefined)
      : undefined;
    const username = input.username?.trim() || savedPair?.username;

    return this.probe({
      host,
      password: typedPair?.password ?? (username ? savedPair?.password : undefined),
      port,
      protocol,
      username,
    });
  };

  /** View for the page, with the writer resolved to a display name. */
  private toView = async (
    stored: AdminConsoleNetworkProxyConfig | undefined,
    row: { updatedAt: Date; updatedBy: string } | undefined,
  ): Promise<AdminConsoleNetworkProxyConfigView> => {
    const config = toNetworkProxyView(stored, row);

    return { ...config, updatedBy: await resolveUpdatedByName(this.db, config.updatedBy) };
  };

  private encryptCredential = async (pair: {
    password: string;
    username: string;
  }): Promise<AdminConsoleNetworkProxyCredential> => {
    const gatekeeper = await this.getGatekeeper();
    // One secret rather than two fields: the pair is only ever used together,
    // and storing it as one string keeps them from drifting apart.
    const ciphertext = await gatekeeper.encrypt(JSON.stringify(pair));

    return {
      ciphertext,
      updatedAt: this.now().toISOString(),
      updatedBy: this.actingUserId,
    };
  };

  private decryptCredential = async (
    credential: AdminConsoleNetworkProxyCredential,
  ): Promise<{ password: string; username: string }> => {
    const gatekeeper = await this.getGatekeeper();
    const { plaintext, wasAuthentic } = await gatekeeper.decrypt(credential.ciphertext);
    if (!wasAuthentic) throw invalidCredential();

    const parsed = JSON.parse(plaintext) as { password?: string; username?: string };

    return { password: parsed.password ?? '', username: parsed.username ?? '' };
  };

  private getGatekeeper = async (): Promise<SecretEncryptor> => {
    if (!this.gatekeeper) {
      this.gatekeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    }

    return this.gatekeeper;
  };
}

export const createAdminConsoleNetworkProxyService = (
  db: LobeChatDatabase,
  actingUserId: string,
  options?: AdminConsoleNetworkProxyServiceOptions,
) => new AdminConsoleNetworkProxyService(db, actingUserId, options);

// ── injection path ──────────────────────────────────────────────────────────

interface GitProxyCacheEntry {
  expiresAt: number;
  value: Promise<ResolvedGitProxy | null>;
}

let cacheEntry: GitProxyCacheEntry | undefined;
/** Bumped by `invalidateGitProxyCache()` so a slow read cannot repopulate. */
let cacheGeneration = 0;

/** Called by the write path: a saved config takes effect on the next git call. */
export const invalidateGitProxyCache = (): void => {
  cacheGeneration += 1;
  cacheEntry = undefined;
};

/**
 * The proxy every git injection point calls (CUST-026).
 *
 * `null` when the feature is off, when the address is unusable, or when
 * the target host is in the bypass list — a caller that gets `null` must fall back
 * to "no proxy" rather than to an empty string, so a broken configuration never
 * silently routes traffic somewhere unintended. `proxyUrl` contains the
 * password: it is for an environment variable or a git config entry, never for
 * a response body or a log line.
 *
 * Cached for {@link GIT_PROXY_CACHE_TTL_MS} because it is read on the hot path
 * of every device command; a save clears the cache immediately.
 */
export const resolveGitProxy = async (
  db: LobeChatDatabase,
  options: { host?: string; now?: () => Date; ttlMs?: number } = {},
): Promise<ResolvedGitProxy | null> => {
  // Cache the configuration, not the bypass decision: git and API hosts differ.
  const proxy = await cachedGitProxy(db, options);
  return proxy && !isNoProxyHost(options.host ?? GITHUB_PROXY_HOST, proxy.noProxy) ? proxy : null;
};

const cachedGitProxy = async (
  db: LobeChatDatabase,
  options: { now?: () => Date; ttlMs?: number },
) => {
  // `.getTime()`: `now` is a clock the tests hand in, and comparing a `Date`
  // against `expiresAt` (a number) is a comparison TypeScript refuses — the
  // dates would compare as strings and expire in the wrong order.
  const now = options.now?.().getTime() ?? Date.now();

  if (cacheEntry && cacheEntry.expiresAt > now) return cacheEntry.value;

  const generation = cacheGeneration;
  const value = loadGitProxy(db).catch((error) => {
    // A database hiccup must not turn into "route everything direct" silently;
    // the previous good value (if any) is already replaced, so report and skip.
    console.error('[networkProxy] failed to read config.networkProxy:', error);
    return null;
  });

  const entry: GitProxyCacheEntry = {
    expiresAt: now + (options.ttlMs ?? GIT_PROXY_CACHE_TTL_MS),
    value,
  };

  cacheEntry = entry;
  // Drop the entry when the generation moved on while it was being computed,
  // otherwise a stale value would outlive the save that superseded it.
  void value.then(() => {
    if (generation !== cacheGeneration && cacheEntry === entry) cacheEntry = undefined;
  });

  return value;
};

const loadGitProxy = async (db: LobeChatDatabase): Promise<ResolvedGitProxy | null> => {
  const model = new AdminConsoleSettingsModel(db);
  const row = await model.getSettings();
  const stored = normalizeStoredProxy(row?.config?.networkProxy);

  if (!stored?.enabled) return null;

  const credential = stored.credential
    ? await decryptStoredCredential(stored.credential)
    : undefined;

  const proxyUrl = buildProxyUrl({
    host: stored.host,
    password: credential?.password,
    port: stored.port,
    protocol: stored.protocol,
    username: credential?.username,
  });
  if (!proxyUrl) return null;

  return { noProxy: stored.noProxy, proxyUrl };
};

const decryptStoredCredential = async (
  credential: AdminConsoleNetworkProxyCredential,
): Promise<{ password: string; username: string } | undefined> => {
  try {
    const gatekeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    const { plaintext, wasAuthentic } = await gatekeeper.decrypt(credential.ciphertext);
    if (!wasAuthentic) return undefined;

    const parsed = JSON.parse(plaintext) as { password?: string; username?: string };

    return { password: parsed.password ?? '', username: parsed.username ?? '' };
  } catch (error) {
    // A rotated-away secret decrypts to nothing: route direct instead of
    // sending a half-credential to a proxy that would reject it.
    console.error('[networkProxy] stored credential could not be decrypted:', error);
    return undefined;
  }
};
