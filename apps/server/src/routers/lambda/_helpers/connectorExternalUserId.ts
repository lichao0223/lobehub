import type { LobeChatDatabase } from '@lobechat/database';
import { and, eq } from 'drizzle-orm';

import { account } from '@/database/schemas/betterAuth';
import { YF_EXTERNAL_USER_ID_PLACEHOLDER } from '@/libs/mcp/requestHeaders';

/**
 * CUST-029 §5.2 防呆：手工 connector 里把 `$[yf-userId]` 当请求头值填写的场景。
 *
 * `$[yf-userId]` 是御风数字助理镜像同步的模板占位符，运行期只按**同一行**
 * `metadata.externalUserId` 替换；该键只有镜像同步（`connectorMirror`）会写。
 * 手工建的行没有这个键，占位符原样发出，对端（如 open-design 的默认模型接口）
 * 拿到字面量直接 500。历史上万锐的 `open-design` base 行（2026-12-22 手工建）
 * 即因此 `start_run` 全部失败，最终删行解决。
 *
 * 这里在路由层写入时兜底：请求头值含占位符、行上又没有 `externalUserId` 时，
 * 从当前用户的 `tellhow-sso` 账号查出 `account_id` 补上。没有 SSO 账号就维持
 * 现状（占位符原样保留），不报错 —— 与运行期解析的行为一致。
 *
 * 只兜底不校验：客户端显式传了 `externalUserId` 时以客户端为准吗？不。该键在
 * `SERVER_OWNED_METADATA_KEYS` 中，`withServerOwnedMetadata` 在 create 时会
 * 丢弃客户端值、update 时保留存储值，本函数只负责「两边都没有」的补齐。
 */
export const withExternalUserIdFallback = async (
  db: LobeChatDatabase,
  userId: string,
  metadata: Record<string, unknown> | null | undefined,
): Promise<Record<string, unknown> | null | undefined> => {
  if (!metadata || typeof metadata !== 'object') return metadata;
  const headers = (metadata as Record<string, unknown>).customHeaders;
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return metadata;
  const hasPlaceholder = Object.values(headers).some(
    (v) => typeof v === 'string' && v.includes(YF_EXTERNAL_USER_ID_PLACEHOLDER),
  );
  if (!hasPlaceholder) return metadata;
  // 行上已有 externalUserId（镜像同步写入的）就不动 —— 运行期本来就能替换。
  if (typeof metadata.externalUserId === 'string' && metadata.externalUserId.trim()) {
    return metadata;
  }

  const [sso] = await db
    .select({ accountId: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'tellhow-sso')))
    .limit(1);
  if (!sso?.accountId) return metadata;

  return { ...metadata, externalUserId: sso.accountId };
};
