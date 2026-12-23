/**
 * CUST-029: 御风平台「数字助理」全量镜像同步。
 *
 * 一个入口 `syncExternalAssistants({ externalUserId, userId }, deps)`：
 * 1. 拉对端助理列表；
 * 2. 逐个 upsert 本地 agent（`metadata.externalAssistantId` 作幂等键）；
 * 3. 技能指纹变化时才下 ZIP → 拆包 → 写 agent 自有技能；
 * 4. 删掉本地有、对端已无的外部助理。
 *
 * **失败安全（设计文档 §3.4）**：只有对端返回 `200 + code:0 + data 为数组` 才进入
 * 覆盖 / 删除。超时、非 200、契约不符、解析失败一律整轮跳过，本地一条都不动。
 *
 * 并发不加锁：幂等键 + 唯一索引已经让重复执行安全（同一用户并发登录就是重复执行）。
 */
import { type LobeChatDatabase } from '@lobechat/database';
import debug from 'debug';

import {
  createExternalAgent,
  deleteExternalAgent,
  listLocalExternalAgents,
  mergeAgentMetadata,
  readAgentMetadata,
  updateExternalAgent,
} from './agentMirror';
import { fetchAssistantSkillsZip, fetchUserAssistants, skillsFingerprint } from './client';
import { type ConnectorMirrorDeps, mirrorAssistantConnectors } from './connectorMirror';
import { mirrorAssistantSkills } from './skillMirror';
import type { AgentSyncOutcome, NormalizedAssistant, SyncSummary } from './types';
import { EXTERNAL_AGENT_META_KEYS } from './types';

export { buildSystemRole, toAgentPatch } from './agentMirror';
export {
  EXTERNAL_ASSISTANT_RETRIES,
  EXTERNAL_ASSISTANT_TIMEOUT_MS,
  fetchAssistantSkillsZip,
  fetchUserAssistants,
  normalizeAssistant,
  normalizeAssistantTools,
  normalizeRequestHeaders,
  skillsFingerprint,
} from './client';
export {
  type ConnectorMirrorDeps,
  externalConnectorMetadata,
  mirrorAssistantConnectors,
} from './connectorMirror';
export { mirrorAssistantSkills, parseSkillsArchive, toSkillName } from './skillMirror';
export * from './types';

const log = debug('lobe-chat:service:external-assistant');

/**
 * agent 侧的落库操作。打包成接口只为让单测能断言「失败时一次都没被调用」——
 * 用 mock 模型去证明「没删」比读数据库更直接。
 */
export interface AgentMirrorDeps {
  create: typeof createExternalAgent;
  delete: typeof deleteExternalAgent;
  list: typeof listLocalExternalAgents;
  readMetadata: typeof readAgentMetadata;
  update: typeof updateExternalAgent;
  writeMetadata: typeof mergeAgentMetadata;
}

export const defaultAgentMirror: AgentMirrorDeps = {
  create: createExternalAgent,
  delete: deleteExternalAgent,
  list: listLocalExternalAgents,
  readMetadata: readAgentMetadata,
  update: updateExternalAgent,
  writeMetadata: mergeAgentMetadata,
};

export interface SyncExternalAssistantsDeps {
  agents?: Partial<AgentMirrorDeps>;
  /** MCP 镜像依赖（`ConnectorModel` / `ConnectorToolModel`）；注入点，便于单测替换掉真实数据库模型。 */
  connectors?: Partial<ConnectorMirrorDeps>;
  db: LobeChatDatabase;
  /** 拉助理列表；注入点，便于单测替换掉真实网络。 */
  fetchList?: typeof fetchUserAssistants;
  /** 拉技能 ZIP；注入点，便于单测替换掉真实网络。 */
  fetchSkillsZip?: typeof fetchAssistantSkillsZip;
  /**
   * 助理 MCP → agent 维度 connector；
   * 注入点，便于单测断言「列表失败一条不写不删」「单助理 connector 失败不影响其它结果」。
   */
  mirrorConnectors?: typeof mirrorAssistantConnectors;
  /** ZIP → 技能；注入点，便于单测断言「指纹没变就不下载」。 */
  mirrorSkills?: typeof mirrorAssistantSkills;
  workspaceId?: string;
}

/**
 * 同步一个外部用户的全部数字助理。
 *
 * 永不抛错：调用方是 SSO 回调，同步失败不能让用户登不进来。失败写进返回摘要与日志。
 */
export async function syncExternalAssistants(
  params: { externalUserId: string; userId: string },
  deps: SyncExternalAssistantsDeps,
): Promise<SyncSummary> {
  const { externalUserId, userId } = params;
  const { db, workspaceId } = deps;
  const agents: AgentMirrorDeps = { ...defaultAgentMirror, ...deps.agents };
  const fetchList = deps.fetchList ?? fetchUserAssistants;
  const fetchSkillsZip = deps.fetchSkillsZip ?? fetchAssistantSkillsZip;
  const mirrorSkills = deps.mirrorSkills ?? mirrorAssistantSkills;
  const mirrorConnectors = deps.mirrorConnectors ?? mirrorAssistantConnectors;

  const summary: SyncSummary = {
    created: 0,
    deleted: 0,
    outcomes: [],
    status: 'synced',
    updated: 0,
  };

  const list = await fetchList(externalUserId);
  if (!list.ok) {
    // §3.4：对端不可用 ≠ 对端为空。整轮放弃，本地 agent 与技能一条都不删。
    log('skip sync for user %s: %s', userId, list.reason);

    return { ...summary, error: list.reason, status: 'failed' };
  }

  const remote = list.assistants;
  const local = await agents.list(db, userId, workspaceId);
  const localByExternalId = new Map(local.map((row) => [row.externalAssistantId, row]));
  const remoteIds = new Set(remote.map((assistant) => assistant.id));
  const syncedAt = new Date().toISOString();

  for (const assistant of remote) {
    try {
      const outcome = await syncOneAssistant({
        agents,
        assistant,
        db,
        existing: localByExternalId.get(assistant.id),
        externalUserId,
        fetchSkillsZip,
        mirrorConnectors,
        mirrorSkills,
        connectorsDeps: deps.connectors,
        syncedAt,
        userId,
        workspaceId,
      });

      summary.outcomes.push(outcome);
      if (outcome.action === 'created') summary.created += 1;
      if (outcome.action === 'updated') summary.updated += 1;
    } catch (error) {
      // 单个助理失败只影响它自己，其它助理照常同步。
      log('failed to sync assistant %s of user %s: %o', assistant.id, userId, error);
      summary.outcomes.push({
        action: 'failed',
        externalAssistantId: assistant.id,
        name: assistant.name,
        reason: (error as Error)?.message,
      });
    }
  }

  // 本地有、对端无 → 删。走到这里说明列表可信（`ok:true` 且 data 是数组）。
  for (const row of local) {
    if (remoteIds.has(row.externalAssistantId)) continue;

    try {
      await agents.delete(db, userId, row.id, workspaceId);
      summary.deleted += 1;
      summary.outcomes.push({ action: 'deleted', externalAssistantId: row.externalAssistantId });
    } catch (error) {
      log('failed to delete agent %s of user %s: %o', row.id, userId, error);
      summary.outcomes.push({
        action: 'failed',
        externalAssistantId: row.externalAssistantId,
        reason: (error as Error)?.message,
      });
    }
  }

  return summary;
}

/**
 * 一个助理的三态处理：建 / 覆盖，然后镜像 MCP，再按指纹决定要不要重下技能。
 *
 * 失败边界：
 * - MCP 镜像失败只记 `reason`（`connectors failed: ...`），agent 行与技能照常；
 * - 技能失败只记 `reason`（`skills failed: ...`），agent 行与 MCP 照常；
 * 任一侧都不抛出、不让另一侧回滚。
 */
async function syncOneAssistant(params: {
  agents: AgentMirrorDeps;
  assistant: NormalizedAssistant;
  connectorsDeps?: Partial<ConnectorMirrorDeps>;
  db: LobeChatDatabase;
  existing?: { externalAssistantId: string; id: string };
  /** 当前用户的外部 userId：透传给 connector 镜像，写进 metadata 供运行期替换请求头模板。 */
  externalUserId: string;
  fetchSkillsZip: typeof fetchAssistantSkillsZip;
  mirrorConnectors: typeof mirrorAssistantConnectors;
  mirrorSkills: typeof mirrorAssistantSkills;
  syncedAt: string;
  userId: string;
  workspaceId?: string;
}): Promise<AgentSyncOutcome> {
  const {
    agents,
    assistant,
    connectorsDeps,
    db,
    existing,
    externalUserId,
    fetchSkillsZip,
    mirrorConnectors,
    mirrorSkills,
    syncedAt,
    userId,
    workspaceId,
  } = params;

  let agentId: string;
  let action: 'created' | 'updated';

  if (existing) {
    await agents.update(db, userId, existing.id, assistant, syncedAt, workspaceId);
    agentId = existing.id;
    action = 'updated';
  } else {
    agentId = await agents.create(db, userId, assistant, syncedAt, workspaceId);
    action = 'created';
  }

  const baseOutcome: Pick<AgentSyncOutcome, 'action' | 'agentId' | 'externalAssistantId' | 'name'> =
    { action, agentId, externalAssistantId: assistant.id, name: assistant.name };
  const reasons: string[] = [];

  // MCP 镜像（§5.1）：失败只影响自己的 tools/connector 计数，不影响 agent 与技能。
  // 外层只在列表拉取 ok:true 时才走到这里，所以本函数内的覆盖 / 删除都基于可信的列表。
  let connectors: AgentSyncOutcome['connectors'];
  try {
    connectors = await mirrorConnectors(
      {
        agentId,
        db,
        externalAssistantId: assistant.id,
        externalUserId,
        tools: assistant.tools,
        userId,
        workspaceId,
      },
      connectorsDeps as ConnectorMirrorDeps | undefined,
    );
  } catch (error) {
    log('failed to mirror connectors of assistant %s: %o', assistant.id, error);
    reasons.push(`connectors failed: ${(error as Error)?.message}`);
  }

  const fingerprint = skillsFingerprint(assistant.skills);
  const stored = (await agents.readMetadata(db, userId, agentId, workspaceId))?.[
    EXTERNAL_AGENT_META_KEYS.skillsFingerprint
  ];

  const finish = (
    extra: Partial<Pick<AgentSyncOutcome, 'connectors' | 'reason' | 'skills'>> = {},
  ): AgentSyncOutcome => {
    const reasonParts = [...reasons, extra.reason].filter((part): part is string => !!part);
    return {
      ...baseOutcome,
      ...(connectors ? { connectors } : {}),
      ...(extra.skills ? { skills: extra.skills } : {}),
      ...(reasonParts.length > 0 ? { reason: reasonParts.join('; ') } : {}),
    };
  };

  // 指纹没变（且不是首次）就不下 ZIP：一次登录 2 个助理、26 个技能，
  // 每次重下 240KB ZIP 是纯粹的浪费。
  if (typeof stored === 'string' && stored === fingerprint) {
    return finish();
  }

  const zip = await fetchSkillsZip(assistant.id);
  if (!zip.ok) {
    // 单个助理的技能失败只跳过它自己：agent 行已经同步好，指纹保持旧值，
    // 下次登录会再试一次。
    return finish({ reason: `skills skipped: ${zip.reason}` });
  }

  try {
    const skills = await mirrorSkills({ agentId, buffer: zip.buffer, db, userId, workspaceId });

    // 只有技能同步成功后才记指纹，否则下次登录会以为「已经是最新」而跳过重试。
    await agents.writeMetadata(
      db,
      userId,
      agentId,
      { [EXTERNAL_AGENT_META_KEYS.skillsFingerprint]: fingerprint },
      workspaceId,
    );

    return finish({ skills });
  } catch (error) {
    return finish({ reason: `skills failed: ${(error as Error)?.message}` });
  }
}
