import { createHmac, timingSafeEqual } from 'node:crypto';

import { getServerDBConfig } from '@/config/db';

const YUFENG_WEBHOOK_SECRET_FALLBACK_KEY = 'lobehub-yufeng-webhook-secret';

/**
 * 派生 yufeng 推送口令（43 位 base64url）。
 *
 * v6：口令由 LobeHub 在 B2 下发给御风，御风只存不用想。派生是
 * `(serverKey, botToken)` 的纯函数，B2 注册（start / reconcile）与入站校验
 * 两侧天然一致，无需落库；御风重置注册后拿到的仍是同一串。参数与推导方式
 * 与 telegram/helpers.ts 的派生一致（HMAC-SHA256 → base64url）。
 */
export function deriveYufengWebhookSecret(botToken: string, serverKey?: string): string {
  return createHmac('sha256', serverKey || YUFENG_WEBHOOK_SECRET_FALLBACK_KEY)
    .update(botToken)
    .digest('base64url');
}

/** 当前 bot 的下发口令：HMAC(KEY_VAULTS_SECRET, botToken)。 */
export function resolveYufengSecretToken(botToken: string): string {
  return deriveYufengWebhookSecret(botToken, getServerDBConfig().KEY_VAULTS_SECRET);
}

/**
 * 恒时比对入站口令与派生口令（值大小写敏感）。缺失/不匹配都返回 false。
 */
export function verifyYufengSecretToken(
  received: string | null | undefined,
  expected: string,
): boolean {
  if (!received || !expected) return false;
  const given = Buffer.from(received);
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}
