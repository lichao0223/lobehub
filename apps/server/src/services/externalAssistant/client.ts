/**
 * CUST-029: 御风平台「数字助理」对端客户端。
 *
 * 两个只读 GET，都用网关派生的绝对地址（CUST-028 的 `tellhowGateway`）：
 * - 列表：`{digitalEmployeeBaseUrl}/user-assistants/by-user/{externalUserId}`
 * - 技能包：`{digitalEmployeeBaseUrl}/{assistantId}/skills-zip-public`
 *
 * 约定：
 * - 超时 8s，超时与网络错误都按「对端不可用」返回 `ok:false`，绝不抛给调用方；
 * - 对端契约（`200` + `code === 0` + `data` 为数组）不满足时同样 `ok:false`；
 * - 只有通过校验的响应才会被上层用于覆盖 / 删除本地数据（设计文档 §3.4）。
 */
import debug from 'debug';

import { resolveTellhowGateway } from '@/envs/tellhowGateway';

import type {
  AssistantListResult,
  NormalizedAssistant,
  NormalizedConnectorTool,
  SkillsZipResult,
  TellhowAssistant,
  TellhowAssistantTool,
  TellhowToolRequestHeader,
} from './types';

const log = debug('lobe-chat:service:external-assistant');

/** 单次请求超时。对端内网直连约 35ms，8s 足够覆盖抖动，又不至于把登录流程挂住。 */
export const EXTERNAL_ASSISTANT_TIMEOUT_MS = 8000;

/**
 * 网关过渡期（`/dev-platform` 前缀）对端偶发返回 404：负载均衡后面新旧实例并存，
 * 旧实例没有这两个路由。幂等 GET 重试即可命中新实例。
 *
 * ponytail: 对端摘掉旧实例后可删掉这段重试与 `EXTERNAL_ASSISTANT_RETRIES`。
 */
export const EXTERNAL_ASSISTANT_RETRIES = 3;

const RETRY_DELAY_MS = 120;

type FetchLike = typeof fetch;

export interface ExternalAssistantClientOptions {
  /** 网关根地址；缺省读 `TELLHOW_GATEWAY_URL`。测试注入用。 */
  baseUrl?: string;
  fetchImpl?: FetchLike;
  retries?: number;
  timeoutMs?: number;
}

/** 对端统一响应信封。 */
interface Envelope {
  code?: number | string;
  data?: unknown;
  msg?: string;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 串起网关地址与助理子路径。
 *
 * 不直接用 `tellhowGateway` 常量：单测与脚本需要能传入临时 baseUrl，而进程级常量在
 * 导入时就固化了。
 */
export const buildDigitalEmployeeUrls = (baseUrl?: string) => {
  const gateway = resolveTellhowGateway(baseUrl ?? process.env.TELLHOW_GATEWAY_URL);
  const base = gateway.digitalEmployeeBaseUrl;
  if (!base) return {};

  return {
    listingBase: `${base}/user-assistants/by-user`,
    skillsZipBase: base,
  };
};

/** 对端 `skills[]` 的指纹：`id + name` 排序后拼接，任一项变化即视为技能集变化。 */
export const skillsFingerprint = (skills: TellhowAssistant['skills']): string => {
  const parts = (skills ?? [])
    .map((skill) => `${skill?.id ?? ''}:${skill?.name ?? ''}`)
    .filter((part) => part !== ':')
    .sort();

  return parts.join('|');
};

/** Header name 必须是 RFC 9110 token；value 不得含 CR/LF（同 `connectorEval` 的校验）。 */
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * 对端 `tools[].requestHeaders` → 落库用的 name→value 映射。
 *
 * - `name` trim 后必须是合法 header 名、且 `value` 是无换行的字符串才收（其余字段如 `source` 忽略）；
 * - `value` 原样保留（模板占位符如 `$[yf-userId]` 不在解析期替换，运行期由
 *   `resolveRequestHeaders` 替换）；
 * - 重名后者覆盖前者；
 * - 缺字段 / 非数组 / 全是无效项一律返回 `{}`（上层据此显式覆盖旧值）。
 */
export const normalizeRequestHeaders = (
  headers: TellhowAssistantTool['requestHeaders'],
): Record<string, string> => {
  if (!Array.isArray(headers)) return {};

  const result: Record<string, string> = {};
  for (const raw of headers as (TellhowToolRequestHeader | null | undefined)[]) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
    if (
      !name ||
      !HEADER_NAME_RE.test(name) ||
      typeof raw?.value !== 'string' ||
      /[\r\n]/.test(raw.value)
    )
      continue;
    result[name] = raw.value;
  }
  return result;
};

/**
 * 对端 `tools[]` → 落库用的 MCP 列表。
 *
 * - 缺 `id` 或缺 `endpoint` 的条目丢弃（建不出可用的 connector 行）；
 * - `name` 缺省回落到 `id`（`user_connectors.name` 是 NOT NULL）；
 * - `allowedTools` 只保留非空字符串并去重（顺序保持）；为空时写空数组，
 *   上层据此**跳过** tools 写入，而不是清空本地已有 tools；
 * - `requestHeaders` 收成 name→value 映射，模板值原样保留；缺字段 / 空数组为 `{}`；
 * - `endpoint` 原样保留（含 `?Authorization=...` 的 query，不裁剪不改编码）；
 * - 同一 `id` 重复出现只取第一条（避免同一 agent 下两行同 identifier）。
 */
export const normalizeAssistantTools = (
  tools: TellhowAssistant['tools'],
): NormalizedConnectorTool[] => {
  if (!Array.isArray(tools)) return [];

  const seen = new Set<string>();
  const normalized: NormalizedConnectorTool[] = [];

  for (const raw of tools as (TellhowAssistantTool | null | undefined)[]) {
    const id = typeof raw?.id === 'string' ? raw.id.trim() : '';
    const endpoint = typeof raw?.endpoint === 'string' ? raw.endpoint.trim() : '';
    if (!id || !endpoint || seen.has(id)) continue;
    seen.add(id);

    const name = (typeof raw?.name === 'string' ? raw.name.trim() : '') || id;
    const allowedTools = Array.isArray(raw?.allowedTools)
      ? [
          ...new Set(
            raw.allowedTools
              .filter((t): t is string => typeof t === 'string' && !!t.trim())
              .map((t) => t.trim()),
          ),
        ]
      : [];

    normalized.push({
      allowedTools,
      endpoint,
      id,
      name,
      requestHeaders: normalizeRequestHeaders(raw?.requestHeaders),
    });
  }

  return normalized;
};

/** 对端字段 → 落库可用的规范化助理；缺 `id` 或 `name` 的条目直接丢弃（视为无效数据）。 */
export const normalizeAssistant = (
  assistant: TellhowAssistant,
): NormalizedAssistant | undefined => {
  const id = typeof assistant?.id === 'string' ? assistant.id.trim() : '';
  const name = typeof assistant?.name === 'string' ? assistant.name.trim() : '';
  if (!id || !name) return undefined;

  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

  return {
    categoryName: text(assistant.categoryName),
    constraints: text(assistant.constraints),
    description: text(assistant.description),
    // 对端显式 `enabled: false` 的助理仍然落库（用户可能在 LobeHub 侧还要看），
    // 只有缺字段时才当作启用，避免 undefined 把助理整批丢掉。
    enabled: assistant.enabled !== false,
    id,
    name,
    personality: text(assistant.personality),
    skills: Array.isArray(assistant.skills) ? assistant.skills : [],
    tools: normalizeAssistantTools(assistant.tools),
  };
};

/**
 * 带超时与 404 重试的 GET。
 *
 * 返回值三种语义严格分开：`retryable` 只用于「再试一次可能就好」，一旦拿到任何
 * 非 404 的 HTTP 响应就停止重试——重试改变不了 500 或 401。
 */
async function fetchWithRetry(
  url: string,
  options: { fetchImpl: FetchLike; retries: number; timeoutMs: number },
): Promise<{ body: Response } | { reason: string }> {
  const { fetchImpl, retries, timeoutMs } = options;
  let lastReason = 'unknown error';

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        headers: { accept: 'application/json, application/zip' },
        method: 'GET',
        signal: controller.signal,
      });

      if (response.ok) return { body: response };

      // ponytail: 网关过渡期的 404 重试，对端摘掉旧实例后可删。
      if (response.status === 404 && attempt < retries) {
        lastReason = `HTTP 404 on ${url}`;
        log('GET %s → 404, retry %d/%d', url, attempt + 1, retries);
      } else {
        return { reason: `HTTP ${response.status} on ${url}` };
      }
    } catch (error) {
      lastReason = `${(error as Error)?.name === 'AbortError' ? 'timeout' : 'network error'}: ${(error as Error)?.message}`;
      // 超时不重试：8s 已经是一次完整的等待，再等两轮只会拖住登录后的后台任务。
      if ((error as Error)?.name === 'AbortError') return { reason: lastReason };
    } finally {
      clearTimeout(timer);
    }

    if (attempt < retries) await delay(RETRY_DELAY_MS * (attempt + 1));
  }

  return { reason: lastReason };
}

/**
 * 拉取某个外部用户名的助理列表。
 *
 * 只有 `200 && code === 0 && Array.isArray(data)` 才算成功。任何其它情况——超时、
 * 非 200、`code !== 0`、`data` 不是数组、JSON 解析失败——都返回 `ok:false`，调用
 * 方据此放弃本次同步，本地数据一条都不动。
 */
export async function fetchUserAssistants(
  externalUserId: string,
  options: ExternalAssistantClientOptions = {},
): Promise<AssistantListResult> {
  const urls = buildDigitalEmployeeUrls(options.baseUrl);
  if (!urls.listingBase) return { ok: false, reason: 'TELLHOW_GATEWAY_URL is not configured' };

  const userId = externalUserId?.trim();
  if (!userId) return { ok: false, reason: 'externalUserId is empty' };

  const url = `${urls.listingBase}/${encodeURIComponent(userId)}`;
  const outcome = await fetchWithRetry(url, {
    fetchImpl: options.fetchImpl ?? fetch,
    retries: options.retries ?? EXTERNAL_ASSISTANT_RETRIES,
    timeoutMs: options.timeoutMs ?? EXTERNAL_ASSISTANT_TIMEOUT_MS,
  });
  if (!('body' in outcome)) return { ok: false, reason: outcome.reason };

  let payload: Envelope;
  try {
    payload = (await outcome.body.json()) as Envelope;
  } catch (error) {
    return { ok: false, reason: `invalid JSON: ${(error as Error)?.message}` };
  }

  // `code` 可能是 0 或 "0"，与 SSO exchange 的判定保持一致。
  if (payload?.code !== 0 && payload?.code !== '0')
    return { ok: false, reason: `unexpected code: ${String(payload?.code)}` };

  if (!Array.isArray(payload.data)) return { ok: false, reason: 'data is not an array' };

  const assistants = payload.data
    .map((item) => normalizeAssistant(item as TellhowAssistant))
    .filter((item): item is NormalizedAssistant => !!item);

  log('fetched %d assistants for %s', assistants.length, userId);

  return { assistants, ok: true };
}

/** 拉取某个助理的技能 ZIP。失败同样是 `ok:false`，由调用方跳过这一个助理的技能。 */
export async function fetchAssistantSkillsZip(
  assistantId: string,
  options: ExternalAssistantClientOptions = {},
): Promise<SkillsZipResult> {
  const urls = buildDigitalEmployeeUrls(options.baseUrl);
  if (!urls.skillsZipBase) return { ok: false, reason: 'TELLHOW_GATEWAY_URL is not configured' };

  const id = assistantId?.trim();
  if (!id) return { ok: false, reason: 'assistantId is empty' };

  const url = `${urls.skillsZipBase}/${encodeURIComponent(id)}/skills-zip-public`;
  const outcome = await fetchWithRetry(url, {
    fetchImpl: options.fetchImpl ?? fetch,
    retries: options.retries ?? EXTERNAL_ASSISTANT_RETRIES,
    timeoutMs: options.timeoutMs ?? EXTERNAL_ASSISTANT_TIMEOUT_MS,
  });
  if (!('body' in outcome)) return { ok: false, reason: outcome.reason };

  try {
    const arrayBuffer = await outcome.body.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length === 0) return { ok: false, reason: 'empty ZIP body' };

    return { buffer, ok: true };
  } catch (error) {
    return { ok: false, reason: `failed to read ZIP body: ${(error as Error)?.message}` };
  }
}
