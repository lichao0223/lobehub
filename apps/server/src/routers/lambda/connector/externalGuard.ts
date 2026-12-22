import { assertExternalAgentWritableByUser } from '@/database/models/agent/externalGuard';
import type { LobeChatDatabase } from '@/database/type';

interface ConnectorScopeRow {
  agentId?: string | null;
}

interface ConnectorGuardContext {
  serverDB: LobeChatDatabase;
  userId: string;
  workspaceId?: string | null;
}

/**
 * 外部数字助理（御风镜像）名下的 connector 一律只读。
 *
 * 判据只在 connector 自己归属的 agent 上：`agentId` 非空才去问这个 agent 是不是
 * 外部镜像（`assertExternalAgentWritableByUser` 内部已处理「非外部 agent 直接放行」
 * 与镜像同步作用域放行）。不动 `metadata`，也不拦 base 行（`agentId IS NULL`）。
 *
 * 不拦的两种情形：
 * - `agentId` 为空：base 行（个人 / 工作区）与外部助理无关；
 * - 同步服务在 `runAsExternalMirror` 作用域内写入：守卫直接放行。
 */
export const assertConnectorExternalWritable = async (
  ctx: ConnectorGuardContext,
  connector?: ConnectorScopeRow | null,
): Promise<void> => {
  if (!connector?.agentId) return;

  await assertExternalAgentWritableByUser(ctx, connector.agentId);
};
