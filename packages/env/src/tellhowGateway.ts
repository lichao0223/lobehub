/**
 * CUST-028: 御风平台网关（`TELLHOW_GATEWAY_URL`）一处派生所有御风接口。
 *
 * 御风对外接口都挂在同一个网关上，路径集中定义在这里，调用方只拿派生好的绝对
 * 地址，不再各自拼串。首个消费方是 SSO ticket（CUST-007），后续「数字助理同步」
 * 复用同一个网关。
 *
 * 刻意不扩展 `app.ts` / `auth.ts`（CUST-007 约定：上游高频改动文件），本文件只读
 * `process.env`。缺配置时派生结果是 `{}`，不在导入期抛错，避免整站启动失败。
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace NodeJS {
    interface ProcessEnv {
      /** 御风平台网关根地址，例如 `http://192.168.63.22:9999`。 */
      TELLHOW_GATEWAY_URL?: string;
    }
  }
}

/** 网关上的固定路径，相对网关根，不含前导 base、不带尾斜杠。 */
export const TELLHOW_GATEWAY_PATHS = {
  /** 数字员工 / 数字助理列表，外部助理全量同步的数据源。 */
  digitalEmployees: '/dev-platform/dev/de/digital-employees',
  /** 门户直连换 token 时申请 ticket。 */
  ssoTicketCreate: '/auth/sso/ticket/create',
  /** 服务端兑换 ticket，拿用户身份。 */
  ssoTicketExchange: '/auth/sso/ticket/exchange',
} as const;

export interface TellhowGatewayUrls {
  /** 网关根地址：已 trim、已去尾斜杠。 */
  baseUrl: string;
  /** 数字员工列表的完整地址。 */
  digitalEmployeeBaseUrl: string;
  /** ticket 申请的完整地址。 */
  ssoTicketCreateUrl: string;
  /** ticket 兑换的完整地址。 */
  ssoTicketExchangeUrl: string;
}

/** 未配置网关时是 `{}`，所以每个字段在类型上都是可选的。 */
export type TellhowGateway = Partial<TellhowGatewayUrls>;

/**
 * 由网关根地址派生所有御风接口地址。
 *
 * 纯函数：不读 env、不抛错，测试与运行期共用同一份派生规则。空白值与未设置等价，
 * 都当成「没配网关」返回 `{}`，由调用方决定缺什么、缺了是否致命。
 */
export function resolveTellhowGateway(baseUrl?: string): TellhowGateway {
  const base = baseUrl?.trim().replace(/\/+$/, '');
  if (!base) return {};

  return {
    baseUrl: base,
    digitalEmployeeBaseUrl: `${base}${TELLHOW_GATEWAY_PATHS.digitalEmployees}`,
    ssoTicketCreateUrl: `${base}${TELLHOW_GATEWAY_PATHS.ssoTicketCreate}`,
    ssoTicketExchangeUrl: `${base}${TELLHOW_GATEWAY_PATHS.ssoTicketExchange}`,
  };
}

/** 进程级派生结果；未配置 `TELLHOW_GATEWAY_URL` 时是 `{}`。 */
export const tellhowGateway = resolveTellhowGateway(process.env.TELLHOW_GATEWAY_URL);
