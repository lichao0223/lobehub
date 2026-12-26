/**
 * CUST-029: 御风平台「数字助理 / 数字员工」镜像同步的类型定义。
 *
 * 这里只放纯类型与常量：对端响应形状、落库用的 agent 补丁、同步结果摘要。
 * 不引用数据库与 HTTP 客户端，便于单测与复用。
 */

/** 写进 `agents.metadata.externalSource`，也是「这一行是外部镜像」的唯一判据。 */
export const EXTERNAL_AGENT_SOURCE = 'tellhow';

/**
 * `agents.metadata` 里外部助理的键。
 *
 * 为什么放 metadata 而不是加列：这是一次性镜像元数据，只有同步服务读；加列要动
 * 上游 schema 与迁移，与「最小化改动、以后合 upstream」的约束冲突。
 */
export const EXTERNAL_AGENT_META_KEYS = {
  /** 对端助理 id。幂等键：同 id 覆盖同一个本地 agent。 */
  externalAssistantId: 'externalAssistantId',
  /** 对端业务码，目前恒为 `tellhow`。 */
  externalSource: 'externalSource',
  /** 对端 `skills[]` 的指纹，未变则跳过技能 ZIP 下载。 */
  skillsFingerprint: 'skillsFingerprint',
  /** 最近一次同步完成时间（ISO），便于排查「同步没生效」。 */
  externalSyncedAt: 'externalSyncedAt',
} as const;

/**
 * `user_connectors.metadata` 里外部 MCP 镜像的键（与 agent 相同的约定：键名固定，
 * 前端与后续只读守卫按这些键判定「这是御风同步来的连接器」）。
 */
export const EXTERNAL_CONNECTOR_META_KEYS = {
  /** 对端 `tools[].allowedTools`，原样记一份便于排查与删除对比。 */
  allowedTools: 'allowedTools',
  /**
   * 对端 `tools[].requestHeaders` 的 name→value 映射（模板值如 `$[yf-userId]` 原样存）。
   * 运行期由 `resolveRequestHeaders` 替换后合并进 MCP 请求头；空数组写 `{}` 以覆盖旧值。
   */
  customHeaders: 'customHeaders',
  /** 对端助理 id：同一 MCP 被多个助理配置时，各 agent 行靠它区分来源。 */
  externalAssistantId: 'externalAssistantId',
  /** 前端 / 路由层判定「外部镜像」的键：固定 `'externalSource'`，值 `'tellhow'`。 */
  externalSource: 'externalSource',
  /** 对端 `tools[].id`（与 `identifier` 相同，留一份便于对账）。 */
  externalToolId: 'externalToolId',
  /** 当前用户的外部 userId：运行期替换 `customHeaders` 里 `$[yf-userId]` 的值。 */
  externalUserId: 'externalUserId',
} as const;

/** 对端 `tools[].requestHeaders[]` 的一项（实测形状：`name / value / source`）。 */
export interface TellhowToolRequestHeader {
  name?: string | null;
  /** 对端来源标记（实测恒为 `template`），本地不使用。 */
  source?: string | null;
  /** 可以是模板占位符（如 `$[yf-userId]`），落库原样保留，运行期替换。 */
  value?: string | null;
}

/** 对端助理 `tools[]` 里的一个自定义 MCP（实测形状：`id / name / endpoint / allowedTools / requestHeaders`）。 */
export interface TellhowAssistantTool {
  allowedTools?: string[] | null;
  endpoint?: string | null;
  id?: string | null;
  name?: string | null;
  requestHeaders?: TellhowToolRequestHeader[] | null;
}

/** 对端助理列表项里我们用到的字段（对端还有 knowledgeBases，暂不使用）。 */
export interface TellhowAssistantSkill {
  /** 对端技能 id；与 `name` 一起参与指纹，改任一项都视为技能集变化。 */
  id?: string | null;
  name?: string | null;
}

export interface TellhowAssistant {
  categoryCode?: string | null;
  categoryName?: string | null;
  /** 约束清单，对端存的是正则文本，原样拼进 systemRole。 */
  constraints?: string | null;
  description?: string | null;
  enabled?: boolean | null;
  id?: string | null;
  name?: string | null;
  personality?: string | null;
  skills?: TellhowAssistantSkill[] | null;
  tools?: TellhowAssistantTool[] | null;
}

/** 通过校验的对端 MCP：`id` / `endpoint` 一定存在，`name` 缺省回落到 `id`。 */
export interface NormalizedConnectorTool {
  allowedTools: string[];
  endpoint: string;
  id: string;
  name: string;
  /** 对端 `requestHeaders` 的 name→value 映射；缺字段 / 空数组均为 `{}`，模板值原样保留。 */
  requestHeaders: Record<string, string>;
}

/** 通过校验的对端助理：`id` / `name` 一定存在，可以直接落库。 */
export interface NormalizedAssistant {
  categoryName?: string;
  constraints?: string;
  description?: string;
  enabled: boolean;
  id: string;
  name: string;
  personality?: string;
  skills: TellhowAssistantSkill[];
  tools: NormalizedConnectorTool[];
}

/** 列表拉取结果：`ok:false` 一律不得覆盖或删除本地数据。 */
export type AssistantListResult =
  { assistants: NormalizedAssistant[]; ok: true } | { ok: false; reason: string };

export type SkillsZipResult = { buffer: Buffer; ok: true } | { ok: false; reason: string };

/** 落库时写进 agent 行的字段（只覆盖这些，模型 / 头像保持部署默认）。 */
export interface ExternalAgentPatch {
  description?: string | null;
  metadata: Record<string, unknown>;
  systemRole?: string | null;
  title: string;
}

/** 一条 agent 的镜像结果，供日志与手工触发脚本汇报。 */
export interface AgentSyncOutcome {
  action: 'created' | 'deleted' | 'failed' | 'skills-skipped' | 'updated';
  agentId?: string;
  /** MCP 镜像计数；connector 同步失败时省略（原因进 `reason`，agent/skills 结果不受影响）。 */
  connectors?: { created: number; deleted: number; updated: number };
  externalAssistantId: string;
  name?: string;
  reason?: string;
  skills?: { created: number; failed: number; updated: number };
}

export interface SyncSummary {
  created: number;
  /** 从本地删除的助理数（对端已无）。 */
  deleted: number;
  /** 失败原因（拉列表失败时只有它）。 */
  error?: string;
  /** 每个助理的处理结果。 */
  outcomes: AgentSyncOutcome[];
  /** `failed` = 对端不可用 / 契约不符，本地未动；`synced` = 已按对端覆盖。 */
  status: 'failed' | 'skipped' | 'synced';
  updated: number;
}
