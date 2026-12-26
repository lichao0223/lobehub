/**
 * CUST-029 §5.1: 御风数字助理「MCP（tools）」→ agent 维度 `user_connectors` + `user_connector_tools`。
 *
 * 口径（设计文档 §5.1 / 父任务 T-424）：
 * - **每个 agent 一条 `user_connectors` 行**（`agent_id = 该 agent`）。同一 MCP 被 N 个
 *   助理配置 → N 行（不合并、不改表）。
 * - 幂等键 `(agent_id, identifier)`；`user_connectors_agent_identifier_idx` **非唯一**，
 *   所以必须先 `findScopedByIdentifier(identifier, agentId)` 查，命中 `update`、未命中
 *   `create`，不能依赖唯一索引 upsert，否则每次登录都会叠加。
 * - 字段：`identifier = tool.id`、`name = tool.name || tool.id`、`mcpServerUrl = endpoint`
 *   （含 `?Authorization=...` 原样保留）、`sourceType='custom'`、`mcpConnectionType='http'`、
 *   `status='connected'`、`isEnabled=true`、`visibility='public'`；
 *   `metadata` 写 `externalSource:'tellhow'`（前端 / 路由层只读判据的固定键名）+ 对端 id。
 * - **登录同步不访问远端 MCP 列工具**（私网地址 / 凭据拿不到）：只按 `allowedTools` 写
 *   最小 `user_connector_tools` 行（`permission='auto'`，`crudType` 按名称推断）；用户可在
 *   详情页手动「刷新工具」补全 manifest。`allowedTools` 为空则**跳过** tools 写入，绝不清空
 *   已有 tools（避免抹掉用户「刷新工具」的产物）。
 * - 对端已无的 tool：只删本 agent 名下且 `metadata.externalSource === 'tellhow'` 的行
 *   （`connectorModel.delete(id)`，tools 随外键级联）；用户手工行 / base 行绝不碰。
 *   `queryByAgent` 还会返回 `metadata.mountedByAgentId` 指向本 agent 的 base 行，按
 *   `agentId === agentId` 过滤掉。
 * - 所有写入（建 / 改 / 删）都包在 `runAsExternalMirror(...)` 内：后续 connector 路由层
 *   （②）与 ConnectorModel 层可能有只读守卫，镜像同步是唯一合法写入方。
 */
import { type LobeChatDatabase } from '@lobechat/database';
import type { ConnectorVisibility } from '@lobechat/types';
import debug from 'debug';

import { runAsExternalMirror } from '@/database/models/agent/externalGuard';
import { ConnectorModel } from '@/database/models/connector';
import { ConnectorToolModel } from '@/database/models/connectorTool';
import {
  ConnectorMcpConnectionType,
  ConnectorSourceType,
  ConnectorStatus,
  ConnectorToolPermission,
} from '@/database/schemas';
import { inferCrudType } from '@/libs/mcp/utils';

import type { NormalizedConnectorTool } from './types';
import { EXTERNAL_AGENT_SOURCE, EXTERNAL_CONNECTOR_META_KEYS } from './types';

const log = debug('lobe-chat:service:external-assistant');

/** 一个助理的 MCP 镜像计数，写进 `AgentSyncOutcome.connectors`。 */
export interface ConnectorMirrorResult {
  created: number;
  deleted: number;
  updated: number;
}

/**
 * 落库依赖。生产路径由此拿到真实模型；单测注入内存桩，避免为了验证「幂等 / 删除范围」
 * 起数据库。
 */
export interface ConnectorMirrorDeps {
  connectors: Pick<
    ConnectorModel,
    'create' | 'delete' | 'findScopedByIdentifier' | 'queryByAgent' | 'update'
  >;
  tools: Pick<ConnectorToolModel, 'upsertMany'>;
}

/** 只认这两个键来判断「这行是本服务写的」；用户手工行的 metadata 没有 externalSource。 */
const externalSourceOf = (metadata: Record<string, unknown> | null | undefined): unknown =>
  metadata?.[EXTERNAL_CONNECTOR_META_KEYS.externalSource];

/** 写进 `user_connectors.metadata` 的外部来源标记（键名固定，前端 ③ 与守卫 ② 依此判定只读）。 */
export const externalConnectorMetadata = (
  tool: NormalizedConnectorTool,
  externalAssistantId: string,
  externalUserId?: string,
): Record<string, unknown> => ({
  [EXTERNAL_CONNECTOR_META_KEYS.allowedTools]: tool.allowedTools,
  // 模板值（如 `$[yf-userId]`）原样保留，运行期由 `resolveRequestHeaders` 替换。
  // 空数组也写 `{}`：显式覆盖，避免上次同步留下的旧请求头残留。
  [EXTERNAL_CONNECTOR_META_KEYS.customHeaders]: tool.requestHeaders,
  [EXTERNAL_CONNECTOR_META_KEYS.externalAssistantId]: externalAssistantId,
  [EXTERNAL_CONNECTOR_META_KEYS.externalSource]: EXTERNAL_AGENT_SOURCE,
  [EXTERNAL_CONNECTOR_META_KEYS.externalToolId]: tool.id,
  // 当前用户的外部 userId：运行期替换 `customHeaders` 里 `$[yf-userId]` 的值。
  // 缺失时值为 undefined，JSON 序列化会丢掉该键（连带清掉上次同步的旧值）。
  [EXTERNAL_CONNECTOR_META_KEYS.externalUserId]: externalUserId,
});

/**
 * 把一个助理的 `tools[]` 镜像到它自己的 agent 维度 connector 行。
 *
 * 调用方（`syncOneAssistant`）只在列表拉取 `ok:true` 后才调用本函数——对端不可用
 * 不等于对端为空，那时的覆盖 / 删除一律不该发生。
 */
export async function mirrorAssistantConnectors(
  params: {
    agentId: string;
    db: LobeChatDatabase;
    externalAssistantId: string;
    /** 当前用户的外部 userId（SSO profile），写进 metadata 供运行期替换请求头模板。 */
    externalUserId?: string;
    tools: NormalizedConnectorTool[];
    userId: string;
    workspaceId?: string;
  },
  deps?: ConnectorMirrorDeps,
): Promise<ConnectorMirrorResult> {
  const { agentId, db, externalAssistantId, externalUserId, tools, userId, workspaceId } = params;
  const connectors: ConnectorMirrorDeps['connectors'] =
    deps?.connectors ?? new ConnectorModel(db, userId, workspaceId);
  const toolsModel: ConnectorMirrorDeps['tools'] =
    deps?.tools ?? new ConnectorToolModel(db, userId, workspaceId);

  const result: ConnectorMirrorResult = { created: 0, deleted: 0, updated: 0 };

  // 写入（建 / 改 / 删）全部在镜像作用域内：后续 connector 只读守卫放行本服务。
  await runAsExternalMirror(async () => {
    for (const tool of tools) {
      const metadata = externalConnectorMetadata(tool, externalAssistantId, externalUserId);
      const fields = {
        isEnabled: true,
        mcpConnectionType: ConnectorMcpConnectionType.http,
        mcpServerUrl: tool.endpoint,
        name: tool.name || tool.id,
        sourceType: ConnectorSourceType.custom,
        status: ConnectorStatus.connected,
        visibility: 'public' as ConnectorVisibility,
      };

      // 先查后写：`(agent_id, identifier)` 索引非唯一，直接插会每次登录叠加一行。
      const existing = await connectors.findScopedByIdentifier(tool.id, agentId);
      let connectorId: string;

      if (existing) {
        // 合并线上已有 metadata：保留运行时可能写入的键（如 capabilities），只覆盖本服务的键。
        await connectors.update(existing.id, {
          ...fields,
          metadata: { ...existing.metadata, ...metadata },
        });
        connectorId = existing.id;
        result.updated += 1;
      } else {
        const created = await connectors.create({
          ...fields,
          agentId,
          identifier: tool.id,
          metadata,
        });
        connectorId = created.id;
        result.created += 1;
      }

      // allowedTools 为空：跳过 tools 写入，绝不清空用户手动「刷新工具」留下的行。
      if (tool.allowedTools.length === 0) continue;

      await toolsModel.upsertMany(
        connectorId,
        tool.allowedTools.map((toolName) => ({
          crudType: inferCrudType(toolName),
          defaultPermission: ConnectorToolPermission.auto,
          toolName,
        })),
      );
    }

    // 删除：本 agent 名下、externalSource 匹配、且对端已无的 identifier。
    // 走到这里说明列表拉取成功（外层保证），所以「对端没有」是可信的。
    const remoteIds = new Set(tools.map((tool) => tool.id));
    const localRows = await connectors.queryByAgent(agentId);

    for (const row of localRows) {
      // queryByAgent 还包含 mountedByAgentId 指向本 agent 的 base 行——只删本 agent 自己的。
      if (row.agentId !== agentId) continue;
      if (externalSourceOf(row.metadata) !== EXTERNAL_AGENT_SOURCE) continue;
      if (remoteIds.has(row.identifier)) continue;

      await connectors.delete(row.id);
      result.deleted += 1;
    }
  });

  log(
    'mirrored %d connectors for agent %s (external %s): created=%d updated=%d deleted=%d',
    tools.length,
    agentId,
    externalAssistantId,
    result.created,
    result.updated,
    result.deleted,
  );

  return result;
}
