import { randomBytes } from 'node:crypto';

import { AdminConsoleSettingsModel, type LobeChatDatabase } from '@lobechat/database';
import type { AdminConsoleImGatewayGenerated, AdminConsoleImGatewayStatus } from '@lobechat/types';

/**
 * IM gateway service token (Yufeng IM server).
 *
 * One shared secret per deployment, stored at
 * `admin_console_settings.config.imGateway.token` (jsonb, zero migration). The
 * Yufeng IM server sends it as `Authorization: Bearer <token>` on its OpenAPI
 * calls. The read path only exposes a last-4 mask; the plaintext is returned
 * exactly once from `generateToken`, which also resets (the stored value is
 * replaced, so the previous token stops working immediately).
 */

const TOKEN_BYTES = 32;
const MASK_CHAR = '•';
const MASK_LENGTH = 8;

/** Last-4 mask shown by the admin page. Never includes the full token. */
export const maskImGatewayToken = (token: string | null | undefined): string | null => {
  if (!token) return null;
  if (token.length <= 4) return MASK_CHAR.repeat(MASK_LENGTH);

  return `${MASK_CHAR.repeat(MASK_LENGTH)}${token.slice(-4)}`;
};

const readStoredToken = (raw: unknown): string | null => {
  if (!raw || typeof raw !== 'object') return null;
  const token = (raw as { token?: unknown }).token;

  return typeof token === 'string' && token.length > 0 ? token : null;
};

/** Stored token, or `null` when none is configured. */
export const resolveImGatewayToken = async (db: LobeChatDatabase): Promise<string | null> => {
  const row = await new AdminConsoleSettingsModel(db).getSettings();

  return readStoredToken(row?.config?.imGateway);
};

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

  /** Generate (or reset) the token; the previous value is replaced. */
  generateToken = async (): Promise<AdminConsoleImGatewayGenerated> => {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');

    await this.model.updateSettingsConfig({ imGateway: { token } }, this.actingUserId);

    return { maskedToken: maskImGatewayToken(token)!, token };
  };
}

export const createAdminConsoleImGatewayService = (db: LobeChatDatabase, actingUserId: string) =>
  new AdminConsoleImGatewayService(db, actingUserId);
