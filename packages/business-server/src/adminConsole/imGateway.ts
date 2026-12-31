import { randomBytes } from 'node:crypto';

import { AdminConsoleSettingsModel, type LobeChatDatabase } from '@lobechat/database';
import type {
  AdminConsoleImGatewayCallbackConfig,
  AdminConsoleImGatewayCallbackDelivery,
  AdminConsoleImGatewayCallbackInput,
  AdminConsoleImGatewayCallbackStatus,
  AdminConsoleImGatewayGenerated,
  AdminConsoleImGatewayStatus,
  ImCallbackState,
} from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { desc, ne } from 'drizzle-orm';

import { imCallbackOutbox } from '@/database/schemas';

/**
 * IM gateway settings (Yufeng IM server): the service token the IM server
 * calls OpenAPI with, and the callback receiver the Hub POSTs run-end events to.
 *
 * Both live in the admin console settings row (`admin_console_settings.config.imGateway`,
 * a jsonb slice — zero migration beyond the callback outbox table). The service
 * token, like the callback secret, is only ever returned masked.
 *
 * `config` merges shallowly (`config || patch`), so a write to one slice of
 * `imGateway` must carry the other along — every writer here reads the row
 * first and spreads the current `imGateway` object.
 */

const TOKEN_BYTES = 32;
const MASK_CHAR = '•';
const MASK_LENGTH = 8;
/** The callback secret mask keeps as many bullets as the design's example. */
const SECRET_MASK_LENGTH = 16;
const CALLBACK_URL_MAX = 2048;
const CALLBACK_KEY_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Last-4 mask shown by the admin page. Never includes the full token. */
export const maskImGatewayToken = (token: string | null | undefined): string | null => {
  if (!token) return null;
  if (token.length <= 4) return MASK_CHAR.repeat(MASK_LENGTH);

  return `${MASK_CHAR.repeat(MASK_LENGTH)}${token.slice(-4)}`;
};

/** Last-3 mask of the callback signing secret. Never includes the whole value. */
export const maskImCallbackSecret = (secret: string | null | undefined): string | null => {
  if (!secret) return null;
  if (secret.length <= 3) return MASK_CHAR.repeat(SECRET_MASK_LENGTH);

  return `${MASK_CHAR.repeat(SECRET_MASK_LENGTH)}${secret.slice(-3)}`;
};

/** `http://` or `https://` with a host — the Hub posts here and refuses redirects. */
export const isImCallbackUrl = (value: string): boolean => {
  if (!value || value.length > CALLBACK_URL_MAX) return false;

  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !!url.hostname;
  } catch {
    return false;
  }
};

/** `X-Hub-Key-Id`: 1–64 letters, digits, `_` or `-`. */
export const isImCallbackKeyId = (value: string): boolean => CALLBACK_KEY_ID.test(value);

/**
 * Decoded byte length of a canonical base64url secret (no padding), or null when
 * the value is not canonical base64url. The protocol requires at least 32 bytes;
 * `imCallbackSecretBytes` is exported so the page can say how short it is.
 */
export const imCallbackSecretBytes = (value: string): number | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;

  const bytes = Buffer.from(value, 'base64url');

  return bytes.toString('base64url') === value ? bytes.length : null;
};

/** Base64URL without padding, ≥ 32 bytes decoded, canonical. */
export const isImCallbackSecret = (value: string): boolean =>
  (imCallbackSecretBytes(value) ?? 0) >= 32;

/** The callback target the worker signs and posts to; null while unconfigured. */
export interface ImCallbackConfig {
  keyId: string;
  secret: string;
  url: string;
}

const readStoredToken = (raw: unknown): string | null => {
  if (!raw || typeof raw !== 'object') return null;
  const token = (raw as { token?: unknown }).token;

  return typeof token === 'string' && token.length > 0 ? token : null;
};

const readStoredCallback = (raw: unknown): AdminConsoleImGatewayCallbackConfig | null => {
  if (!raw || typeof raw !== 'object') return null;
  const callback = (raw as { callback?: unknown }).callback;
  if (!callback || typeof callback !== 'object') return null;

  const { keyId, secret, url } = callback as Record<string, unknown>;
  const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

  return { keyId: str(keyId), secret: str(secret), url: str(url) };
};

/** Stored token, or `null` when none is configured. */
export const resolveImGatewayToken = async (db: LobeChatDatabase): Promise<string | null> => {
  const row = await new AdminConsoleSettingsModel(db).getSettings();

  return readStoredToken(row?.config?.imGateway);
};

/** Stored callback target, or `null` while unconfigured or not valid enough to sign for. */
export const resolveImCallbackConfig = async (
  db: LobeChatDatabase,
): Promise<ImCallbackConfig | null> => {
  const row = await new AdminConsoleSettingsModel(db).getSettings();
  const callback = readStoredCallback(row?.config?.imGateway);
  const { keyId, secret, url } = callback ?? {};

  if (!url || !keyId || !secret) return null;
  if (!isImCallbackUrl(url) || !isImCallbackKeyId(keyId) || !isImCallbackSecret(secret))
    return null;

  return { keyId, secret, url };
};

const invalidCallbackConfig = () =>
  new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_CONSOLE_ERROR.invalidImCallbackConfig });

const toDelivery = (row: {
  attempts: number;
  durationMs: number | null;
  duplicate: boolean | null;
  errorCode: string | null;
  httpStatus: number | null;
  lastAttemptAt: Date | null;
  nextAttemptAt: Date | null;
  state: ImCallbackState;
}): AdminConsoleImGatewayCallbackDelivery => ({
  attempts: row.attempts,
  duplicate: row.duplicate,
  durationMs: row.durationMs,
  errorCode: row.errorCode,
  httpStatus: row.httpStatus,
  lastAttemptAt: row.lastAttemptAt ? row.lastAttemptAt.toISOString() : null,
  nextAttemptAt: row.nextAttemptAt ? row.nextAttemptAt.toISOString() : null,
  state: row.state,
});

export class AdminConsoleImGatewayService {
  private readonly model: AdminConsoleSettingsModel;

  constructor(
    private readonly db: LobeChatDatabase,
    private readonly actingUserId: string,
  ) {
    this.model = new AdminConsoleSettingsModel(db);
  }

  /** Never contains the token: only `configured` and the last-4 mask. */
  getStatus = async (): Promise<AdminConsoleImGatewayStatus> => {
    const row = await this.model.getSettings();
    const token = readStoredToken(row?.config?.imGateway);

    return { configured: Boolean(token), maskedToken: maskImGatewayToken(token) };
  };

  /** Generate (or reset) the token; the previous value is replaced, the callback config kept. */
  generateToken = async (): Promise<AdminConsoleImGatewayGenerated> => {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const row = await this.model.getSettings();
    const current = row?.config?.imGateway ?? {};

    await this.model.updateSettingsConfig({ imGateway: { ...current, token } }, this.actingUserId);

    return { maskedToken: maskImGatewayToken(token)!, token };
  };

  /**
   * The callback card: the stored target (secret masked) and the newest delivery
   * attempt, so the page can paint success / retrying / stopped without a
   * second source of truth.
   */
  getCallbackStatus = async (): Promise<AdminConsoleImGatewayCallbackStatus> => {
    const row = await this.model.getSettings();
    const callback = readStoredCallback(row?.config?.imGateway);

    const [latest] = await this.db
      .select({
        attempts: imCallbackOutbox.attempts,
        durationMs: imCallbackOutbox.lastDurationMs,
        duplicate: imCallbackOutbox.lastDuplicate,
        errorCode: imCallbackOutbox.lastErrorCode,
        httpStatus: imCallbackOutbox.lastHttpStatus,
        lastAttemptAt: imCallbackOutbox.lastAttemptAt,
        nextAttemptAt: imCallbackOutbox.nextAttemptAt,
        state: imCallbackOutbox.state,
      })
      .from(imCallbackOutbox)
      .where(ne(imCallbackOutbox.state, 'awaiting'))
      .orderBy(desc(imCallbackOutbox.updatedAt), desc(imCallbackOutbox.createdAt))
      .limit(1);

    return {
      configured: Boolean(callback?.url && callback.keyId && callback.secret),
      keyId: callback?.keyId ?? null,
      lastDelivery: latest ? toDelivery(latest) : null,
      maskedSecret: maskImCallbackSecret(callback?.secret),
      url: callback?.url ?? null,
    };
  };

  /**
   * Save the callback target. An omitted `secret` keeps the stored one — the
   * page only sends it after the admin chose to change it.
   */
  saveCallback = async (
    input: AdminConsoleImGatewayCallbackInput,
  ): Promise<AdminConsoleImGatewayCallbackStatus> => {
    const row = await this.model.getSettings();
    const current = row?.config?.imGateway ?? {};
    const previous = readStoredCallback(row?.config?.imGateway);
    const url = input.url.trim();
    const keyId = input.keyId.trim();
    const secret = input.secret?.trim() || previous?.secret;

    if (
      !secret ||
      !isImCallbackUrl(url) ||
      !isImCallbackKeyId(keyId) ||
      !isImCallbackSecret(secret)
    ) {
      throw invalidCallbackConfig();
    }

    await this.model.updateSettingsConfig(
      { imGateway: { ...current, callback: { keyId, secret, url } } },
      this.actingUserId,
    );

    return this.getCallbackStatus();
  };
}

export const createAdminConsoleImGatewayService = (db: LobeChatDatabase, actingUserId: string) =>
  new AdminConsoleImGatewayService(db, actingUserId);
