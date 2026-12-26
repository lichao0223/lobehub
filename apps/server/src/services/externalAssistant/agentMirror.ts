/**
 * CUST-029: 御风「数字助理」→ 本地 agent 的映射与落库。
 *
 * 覆盖三态（设计文档 §3.3）：
 * - 对端有、本地无 → 建
 * - 两边都有 → 覆盖（标题 / 描述 / systemRole / 技能）
 * - 本地有、对端无 → 删
 *
 * 删除与覆盖只在列表拉取成功（`ok:true`）时发生；对端超时 / 非 200 / 契约不符时
 * 整轮跳过（§3.4），一个本地行都不动。
 */
import { type LobeChatDatabase } from '@lobechat/database';
import debug from 'debug';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { AgentModel } from '@/database/models/agent';
import { runAsExternalMirror } from '@/database/models/agent/externalGuard';
import { agents } from '@/database/schemas';
import { FileService } from '@/server/services/file';

import type { ExternalAgentPatch, NormalizedAssistant } from './types';
import { EXTERNAL_AGENT_META_KEYS, EXTERNAL_AGENT_SOURCE } from './types';

const log = debug('lobe-chat:service:external-assistant');

/** 约束段标题。constraints 是对端存的正则文本，原样并入 prompt，不在这里求值。 */
export const CONSTRAINTS_HEADING = '## 约束';

/**
 * 由对端人格与约束拼出 `systemRole`。
 *
 * 顺序固定：人格在前，约束在后；缺哪段就跳哪段。两段都缺时返回 `null`——让 agent
 * 回落到部署默认 prompt，而不是写一个空串把默认值顶掉。
 */
export const buildSystemRole = (
  personality?: string | null,
  constraints?: string | null,
): string | null => {
  const body = personality?.trim();
  const rules = constraints?.trim();

  // 只有约束段没有内容时不写标题，否则 prompt 里留一个空章节。
  const parts = [body, rules ? CONSTRAINTS_HEADING : undefined, rules].filter(
    (part): part is string => !!part,
  );

  return parts.length > 0 ? parts.join('\n\n') : null;
};

/** 对端助理 → agent 行补丁。模型 / 头像留空，由部署默认接管（CUST-011）。 */
export const toAgentPatch = (
  assistant: NormalizedAssistant,
  syncedAt: string,
): ExternalAgentPatch => ({
  description: assistant.description ?? null,
  metadata: {
    [EXTERNAL_AGENT_META_KEYS.externalAssistantId]: assistant.id,
    [EXTERNAL_AGENT_META_KEYS.externalSource]: EXTERNAL_AGENT_SOURCE,
    [EXTERNAL_AGENT_META_KEYS.externalSyncedAt]: syncedAt,
  },
  systemRole: buildSystemRole(assistant.personality, assistant.constraints),
  title: assistant.name,
});

/** 本地已有的一行外部 agent。 */
export interface LocalExternalAgent {
  externalAssistantId: string;
  id: string;
  metadata: Record<string, unknown> | null;
}

/** 只在本用户（可选工作区）范围内按 id 取 agent 的 metadata。 */
const agentScope = (userId: string, agentId: string, workspaceId?: string) =>
  and(
    eq(agents.id, agentId),
    eq(agents.userId, userId),
    workspaceId ? eq(agents.workspaceId, workspaceId) : isNull(agents.workspaceId),
    sql`${agents.isDeleted} IS NOT TRUE`,
  );

/** 读一个 agent 的 metadata；不存在时返回 `undefined`（调用方据此判断行是否还在）。 */
export const readAgentMetadata = async (
  db: LobeChatDatabase,
  userId: string,
  agentId: string,
  workspaceId?: string,
): Promise<Record<string, unknown> | undefined> => {
  const [row] = await db
    .select({ metadata: agents.metadata })
    .from(agents)
    .where(agentScope(userId, agentId, workspaceId))
    .limit(1);

  return row ? (row.metadata ?? {}) : undefined;
};

/**
 * 合并写 `agents.metadata`。
 *
 * 必须合并而不是整块覆盖：同一次同步里 agent 写入先落 `externalAssistantId`，技能
 * 同步之后才补 `skillsFingerprint`，整块覆盖会把对方的键擦掉。
 */
export const mergeAgentMetadata = async (
  db: LobeChatDatabase,
  userId: string,
  agentId: string,
  patch: Record<string, unknown>,
  workspaceId?: string,
): Promise<void> => {
  const existing = await readAgentMetadata(db, userId, agentId, workspaceId);
  if (!existing) return;

  // CUST-029 §7.2：`AgentModel.update` 对 metadata 带 `externalSource` 的行硬拦只读。
  // 写指纹的正是这些行，所以必须在本服务自己的镜像作用域里写；作用域只由服务端建立，
  // HTTP 请求进不来。
  await runAsExternalMirror(async () =>
    new AgentModel(db, userId, workspaceId).update(agentId, {
      metadata: { ...existing, ...patch },
    }),
  );
};

/**
 * 列出本地所有「外部来源」的 agent。
 *
 * 只认 `metadata.externalSource = 'tellhow'` 且带 `externalAssistantId` 的行：用户
 * 自己的 agent 就算偶然撞了 metadata 也不会被同步删掉。
 *
 * TODO: `metadata` 上没有索引（本次约束「不加数据库索引」）。当前每用户几十行，
 * 顺序扫描可接受；若单用户 agent 数上千，再评估表达式索引
 * `(user_id, (metadata->>'externalAssistantId'))` 或把外部 id 提成正式列。
 */
export const listLocalExternalAgents = async (
  db: LobeChatDatabase,
  userId: string,
  workspaceId?: string,
): Promise<LocalExternalAgent[]> => {
  const rows = await db
    .select({ id: agents.id, metadata: agents.metadata })
    .from(agents)
    .where(
      and(
        eq(agents.userId, userId),
        workspaceId ? eq(agents.workspaceId, workspaceId) : isNull(agents.workspaceId),
        sql`${agents.isDeleted} IS NOT TRUE`,
        sql`${agents.metadata}->>${EXTERNAL_AGENT_META_KEYS.externalSource} = ${EXTERNAL_AGENT_SOURCE}`,
      ),
    );

  return rows.flatMap((row) => {
    const externalAssistantId = row.metadata?.[EXTERNAL_AGENT_META_KEYS.externalAssistantId];

    return typeof externalAssistantId === 'string' && externalAssistantId
      ? [{ externalAssistantId, id: row.id, metadata: row.metadata ?? null }]
      : [];
  });
};

/**
 * 建一个新 agent。
 *
 * 直接用 `AgentModel.create` 而不是 `AgentService.createAgent`：后者带 workspace 权限
 * 登记与执行目标默认策略，而镜像 agent 不参与共享 / 设备绑定，同步服务也没有那份
 * 上下文。
 */
export const createExternalAgent = async (
  db: LobeChatDatabase,
  userId: string,
  assistant: NormalizedAssistant,
  syncedAt: string,
  workspaceId?: string,
): Promise<string> => {
  const patch = toAgentPatch(assistant, syncedAt);
  const row = await new AgentModel(db, userId, workspaceId).create({
    description: patch.description,
    metadata: patch.metadata,
    systemRole: patch.systemRole,
    title: patch.title,
  });

  return row.id;
};

/**
 * 覆盖一个已有的外部 agent。
 *
 * 只写对端有权威的四个字段；`model` / `provider` / `avatar` 不碰，保持部署默认。
 */
export const updateExternalAgent = async (
  db: LobeChatDatabase,
  userId: string,
  agentId: string,
  assistant: NormalizedAssistant,
  syncedAt: string,
  workspaceId?: string,
): Promise<void> => {
  const patch = toAgentPatch(assistant, syncedAt);
  const existing = await readAgentMetadata(db, userId, agentId, workspaceId);
  if (!existing) return;

  // 见 `mergeAgentMetadata` 的说明：覆盖一行外部助理必须在本服务的镜像作用域内。
  await runAsExternalMirror(async () =>
    new AgentModel(db, userId, workspaceId).update(agentId, {
      description: patch.description,
      metadata: { ...existing, ...patch.metadata },
      systemRole: patch.systemRole,
      title: patch.title,
    }),
  );
};

/**
 * 删一个本地外部 agent，连带放掉它持有的对象（技能资源 / 技能 ZIP）。
 *
 * 技能行随 `owner_agent_id` 的级联一起走，所以不需要单独删技能。
 */
export const deleteExternalAgent = async (
  db: LobeChatDatabase,
  userId: string,
  agentId: string,
  workspaceId?: string,
): Promise<void> => {
  // 删除同样受只读守卫管辖（`agentDeletion` 里对 id 的批量校验）。
  const { releasedFiles } = await runAsExternalMirror(async () =>
    new AgentModel(db, userId, workspaceId).delete(agentId),
  );

  if (releasedFiles.length === 0) return;

  // 对象存储失败不该让整轮同步失败：行已经删了，残留对象由孤儿清理兜底。
  await new FileService(db, userId, workspaceId)
    .deleteFiles(releasedFiles.map((file) => file.url))
    .catch((error) => {
      log('failed to remove released objects of agent %s: %o', agentId, error);
    });
};
