/**
 * CUST-029 §7.2–§7.4：御风平台外部数字助理在 AgentModel 层的只读硬拦。
 *
 * 外部助理的 `agents` 行是**镜像**：标题、描述、systemRole、技能全部由对端权威。
 * 本地改完，下一次 SSO 登录同步就会整轮覆盖 —— 用户看到的是「改了又变回去」。
 *
 * 所以只读必须在数据层拦一次，而不是在 20 多个 procedure 上逐个加守卫：后者漏掉
 * 一个就是一条静默丢失改动的路径，而且每加一个 procedure 都要重新记一次。
 *
 * ## 判据
 *
 * 只有一条：`agents.metadata.externalSource` 非空（同步服务写 `'tellhow'`）。它由
 * 服务端写入、客户端不感知，因此客户端无法靠构造配置补丁绕过 —— `metadata` 是
 * `agents` 自己的列，patch 里塞 `metadata: {}` 也改不了这一行的既有值。
 *
 * ## 放行的例外（§7.4）
 *
 * 1. **置顶 / 取消置顶**：`updateAgentPinned` 走的就是 `update(agentId, { pinned })`。
 *    置顶是用户自己的侧边栏偏好，不是对助理的编辑 —— 只含 `pinned` 的补丁放行。
 * 2. **设备绑定 / 执行目标 / 工作目录**：`agencyConfig.executionTarget` /
 *    `agencyConfig.boundDeviceId` / `agencyConfig.workingDirByDevice`
 *    是**本地运行环境**，对端平台没有这个概念 —— 镜像同步只写 title / description /
 *    systemRole / metadata，从不碰 `agencyConfig`，所以改运行设备或工作目录不会被下一次
 *    同步覆盖。补丁只触及这些键时放行（见 {@link isRuntimeEnvOnlyPatch}）。
 * 3. **模型**：`model` / `provider` 决定用哪个模型跑这个助理，镜像同步不写它们
 *    （留空由部署默认接管，CUST-011），改完不会被同步覆盖。只含这两个键的补丁放行
 *    （见 {@link isModelOnlyPatch}）。
 * 4. **复制**：`duplicate` 走 insert 且不复制 `metadata`，副本是普通 agent，可以随意
 *    编辑；由 `__tests__/agent.externalReadonly.test.ts` 守住。
 *
 * ## 唯一的合法外部写入方
 *
 * 镜像同步服务自己必须能写这些行。它用 {@link runAsExternalMirror} 把自己那一轮
 * 同步包起来，guard 在该作用域内放行。用 `AsyncLocalStorage` 而不是给每个方法加
 * 参数，是为了让上游的改动停在「每处 1 行」：签名不变，绑定方式不变。
 *
 * 这个作用域只能由服务端代码建立，HTTP 请求永远进不来 —— 路由层没有任何入口去
 * 设置它，所以它不会成为一条绕过只读的后门。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { TRPCError } from '@trpc/server';
import { and, eq, inArray } from 'drizzle-orm';

import { agents } from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { type AgentModelContext, createAgentModelContext } from './context';

/** 外部助理只读的错误码。经 `errorData.code` 透出，客户端据此换文案。 */
export const AGENT_EXTERNAL_READONLY = 'AGENT_EXTERNAL_READONLY';

/** `agents.metadata` 里标记外部来源的键；与同步服务写入的键一致。 */
export const EXTERNAL_AGENT_SOURCE_KEY = 'externalSource';

/**
 * 外部助理不可写。
 *
 * 继承 `TRPCError` 并沿用 `cause: { data: { code } }` 约定（与 `DocumentLocked`
 * 同一写法）：`packages/trpc` 的 errorFormatter 把 `cause.data` 原样透出成
 * `errorData`，所以路由层**不需要改任何一行**就能映射成 FORBIDDEN 403 +
 * `code: AGENT_EXTERNAL_READONLY`。
 */
export class AgentExternalReadOnlyError extends TRPCError {
  constructor(readonly agentId: string) {
    super({
      cause: { data: { agentId, code: AGENT_EXTERNAL_READONLY } },
      code: 'FORBIDDEN',
      message:
        'This assistant is mirrored from an external platform and is read-only. ' +
        'Change it on the external platform — the next sign-in syncs it here.',
    });
    this.name = 'AgentExternalReadOnlyError';
  }
}

/**
 * 外部镜像写入作用域。`undefined` = 普通调用方（只读生效）；
 * `true` = 镜像同步服务（放行）。用对象而不是裸 boolean 包一层，便于将来扩展成
 * 「哪个数据源可以写」而不改调用方。
 */
interface ExternalMirrorScope {
  /** 允许写 `metadata.externalSource` 非空的行。 */
  allowExternalSource: boolean;
}

const externalMirrorScope = new AsyncLocalStorage<ExternalMirrorScope>();

/**
 * 在「镜像同步」作用域内执行 `fn`：其间的 `AgentModel` 写入允许落在外部行上。
 *
 * **只给 `apps/server/src/services/externalAssistant` 用。** 别处调用它等于给自己
 * 开了一个绕过只读的后门，代码审查时应当直接拒绝。
 *
 * 作用域随异步调用链传播，所以 `fn` 里 await 出来的任意深度的 `AgentModel` 调用
 * 都在放行范围内，不需要把开关一路往下传。
 */
export const runAsExternalMirror = <T>(fn: () => T): T =>
  externalMirrorScope.run({ allowExternalSource: true }, fn);

/** 当前是否处在镜像同步作用域内。 */
export const isExternalMirrorWrite = (): boolean =>
  externalMirrorScope.getStore()?.allowExternalSource === true;

/** 这一行的 metadata 是否标记为外部来源。非对象 / 缺键 / 空串都不算。 */
export const isExternalAgentMetadata = (metadata: unknown): boolean => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;

  const source = (metadata as Record<string, unknown>)[EXTERNAL_AGENT_SOURCE_KEY];

  return typeof source === 'string' && source.trim().length > 0;
};

/**
 * 只含 `pinned` 的补丁（置顶 / 取消置顶）。
 *
 * 忽略 `undefined`（部分更新里「没提到」与「设成 undefined」同义）；空补丁也算 ——
 * 它不写任何受保护的列，放行不会让外部助理被改动。
 */
export const isPinOnlyPatch = (patch: object | null | undefined): boolean => {
  if (!patch) return false;

  const record = patch as Record<string, unknown>;

  return Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .every((key) => key === 'pinned');
};

/** 运行环境键：本地执行目标、绑定的设备与工作目录，对端平台没有对应概念。 */
const RUNTIME_ENV_AGENCY_KEYS = new Set(['boundDeviceId', 'executionTarget', 'workingDirByDevice']);

const isRuntimeEnvAgencyConfig = (value: unknown): boolean => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined);

  // 空的 `agencyConfig` 不算运行环境补丁：没有指定任何运行环境键，不放行。
  return keys.length > 0 && keys.every((key) => RUNTIME_ENV_AGENCY_KEYS.has(key));
};

/**
 * 只触及运行环境键的补丁（`agencyConfig.executionTarget` / `boundDeviceId` /
 * `workingDirByDevice`）。
 *
 * `updateConfig` 对 `agencyConfig` 做 partial deep-merge，所以只认「补丁里只有
 * `agencyConfig` 这一个外层键，且里面只出现运行环境键」：同时带
 * `heterogeneousProvider` 等其它键，或外层还带 title /
 * description / systemRole / metadata / avatar / slug 的补丁一律不算，继续拦。
 */
export const isRuntimeEnvOnlyPatch = (patch: object | null | undefined): boolean => {
  if (!patch) return false;

  const record = patch as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined);

  return (
    keys.length === 1 && keys[0] === 'agencyConfig' && isRuntimeEnvAgencyConfig(record.agencyConfig)
  );
};

/** 模型选择键：用户在这个部署里用哪个模型跑这个助理。 */
const MODEL_KEYS = new Set(['model', 'provider']);

/**
 * 只改模型的补丁（`model` + `provider`）。
 *
 * 模型同样不是对端权威字段：镜像同步的 `toAgentPatch` 只写 title / description /
 * systemRole / metadata，模型留空由部署默认接管（CUST-011），所以用户在这里选模型
 * 不会被下一次同步覆盖。只认这两个键，混入其它任何键（title / systemRole / chatConfig …）
 * 的补丁继续拦。
 */
export const isModelOnlyPatch = (patch: object | null | undefined): boolean => {
  if (!patch) return false;

  const record = patch as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined);

  return keys.length > 0 && keys.every((key) => MODEL_KEYS.has(key));
};

/** 只在调用方自己的作用域内读 metadata；看不到的行返回 `undefined`。 */
const readScopedMetadata = async (
  ctx: Pick<AgentModelContext, 'db' | 'trashScope'>,
  agentId: string,
): Promise<Record<string, unknown> | null | undefined> => {
  const [row] = await ctx.db
    .select({ metadata: agents.metadata })
    .from(agents)
    .where(and(eq(agents.id, agentId), ctx.trashScope()))
    .limit(1);

  return row ? row.metadata : undefined;
};

/**
 * 外部助理一律拒绝写入；否则立即返回。
 *
 * `patch` 用来识别 §7.4 的例外：只含 `pinned`（置顶）或只触及运行环境键
 * （`agencyConfig.executionTarget` / `boundDeviceId`，见 {@link isRuntimeEnvOnlyPatch}）
 * 的补丁放行。传 `undefined` 表示该方法不存在「无副作用补丁」的情形（改 slug、
 * 改可见性、挂知识库、删除），一律拦。
 *
 * 读不到这一行时（不存在 / 不在调用方作用域内）不抛错：真正那条写语句有自己的作用域
 * 谓词，会自然变成 0 行，这里没必要替它决定。用 `trashScope()` 而非 `ownership()`，
 * 是为了让回收站里的外部行同样不可写。
 */
export const assertExternalAgentWritable = async (
  ctx: Pick<AgentModelContext, 'db' | 'trashScope'>,
  agentId: string,
  patch?: object | null,
): Promise<void> => {
  if (isExternalMirrorWrite()) return;
  if (isPinOnlyPatch(patch)) return;
  if (isRuntimeEnvOnlyPatch(patch)) return;
  if (isModelOnlyPatch(patch)) return;

  const metadata = await readScopedMetadata(ctx, agentId);
  if (!isExternalAgentMetadata(metadata)) return;

  throw new AgentExternalReadOnlyError(agentId);
};

/**
 * 批量版本：任一 id 是外部助理就整体拒绝（删除、批量写）。
 *
 * 一次 `inArray` 查询判完，避免按行 N 次读；有外部行时整批拒，不做「部分成功」——
 * 调用方拿到的是一个明确的拒绝，不会出现「删了一半」。
 */
export const assertExternalAgentsWritable = async (
  ctx: Pick<AgentModelContext, 'db' | 'trashScope'>,
  agentIds: string[],
): Promise<void> => {
  if (isExternalMirrorWrite()) return;
  if (agentIds.length === 0) return;

  const rows = await ctx.db
    .select({ id: agents.id, metadata: agents.metadata })
    .from(agents)
    .where(and(inArray(agents.id, agentIds), ctx.trashScope()));

  const external = rows.find((row) => isExternalAgentMetadata(row.metadata));
  if (!external) return;

  throw new AgentExternalReadOnlyError(external.id);
};

/**
 * 路由层的入口：`AgentModel` 之外、但确实在写这个助理的写入点（目前是 connector
 * 绑定 / 复制 / 挂载，写的是 `user_connectors` 而不是 `agents`）。
 *
 * 不挂到 `AgentModel` 上，是因为它会改变那个 class 的公开方法集合，从而撞坏
 * `__tests__/agent.characterization.test.ts` 里对 upstream 公开面的基线断言 ——
 * 一处定制不值得让 upstream 测试跟着改。
 */
export const assertExternalAgentWritableByUser = async (
  ctx: { serverDB: LobeChatDatabase; userId: string; workspaceId?: string | null },
  agentId: string,
): Promise<void> => {
  if (isExternalMirrorWrite()) return;

  await assertExternalAgentWritable(
    createAgentModelContext({
      db: ctx.serverDB,
      userId: ctx.userId,
      workspaceId: ctx.workspaceId ?? undefined,
    }),
    agentId,
  );
};
