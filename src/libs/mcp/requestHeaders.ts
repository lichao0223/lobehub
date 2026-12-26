/**
 * 外部镜像 connector 的请求头模板解析（CUST-029）。
 *
 * 御风数字助理的 `tools[].requestHeaders` 以 `name → value` 存进
 * `user_connectors.metadata.customHeaders`，其中 `value` 可能是模板占位符
 * （实测 `$[yf-userId]`，代表当前用户的外部 userId）。同步时原样落库，
 * 运行期（构建 MCP 请求参数时）再替换 —— 同一个 connector 行换了用户 / 换了
 * externalUserId 重新同步后自动跟着变。
 *
 * 纯函数、无副作用：只做字符串替换，不读库、不读环境变量。
 */

/** 外部用户 id 的模板占位符（对端 `requestHeaders[].value` 实测值）。 */
export const YF_EXTERNAL_USER_ID_PLACEHOLDER = '$[yf-userId]';

/**
 * 解析一份请求头模板。
 *
 * - `headers` 为空（`undefined` / `null` / `{}` / 非 record）→ 返回 `undefined`，
 *   保持调用点原有「没有自定义头就不传 headers」的语义；
 * - 只保留字符串 value（jsonb 脏数据里非字符串直接丢弃），过滤后为空 → `undefined`；
 * - `$[yf-userId]` 全部替换为 `vars.externalUserId`（可多次出现）；
 * - `externalUserId` 缺失（或空白 / 非字符串）时占位符原样保留，不抛错 —— 便于
 *   排查「为什么发出去的还是模板值」；
 * - 用函数式替换，避免 externalUserId 里的 `$&` / `$1` 被当作替换模式；
 * - 不含占位符的值原样返回。
 */
export const resolveRequestHeaders = (
  headers: Record<string, string> | null | undefined,
  vars?: { externalUserId?: string },
): Record<string, string> | undefined => {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return undefined;

  const entries = Object.entries(headers).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  if (entries.length === 0) return undefined;

  const externalUserId = typeof vars?.externalUserId === 'string' ? vars.externalUserId.trim() : '';
  if (!externalUserId) return Object.fromEntries(entries);

  return Object.fromEntries(
    entries.map(([name, value]) => [
      name,
      value.replaceAll(YF_EXTERNAL_USER_ID_PLACEHOLDER, () => externalUserId),
    ]),
  );
};
