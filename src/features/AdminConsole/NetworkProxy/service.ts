import type {
  AdminConsoleNetworkProxyConfigUpdate,
  AdminConsoleNetworkProxyReadResult,
  AdminConsoleNetworkProxyTestInput,
  AdminConsoleNetworkProxyTestResult,
} from '@lobechat/types';
import {
  ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY,
  ADMIN_NETWORK_PROXY_PROTOCOLS,
} from '@lobechat/types';

import { adminConsoleService } from '@/services/adminConsole';

/**
 * The global git proxy, as the page consumes it (CUST-026).
 *
 * The shapes are the server contract from `@lobechat/types`; this module only
 * flattens `{ config }` for the component and names the few constants the form
 * picks its defaults from. It exists so the page has one import for "read,
 * write, probe" and does not talk to `lambdaClient` directly.
 */

export type NetworkProxyProtocol = (typeof ADMIN_NETWORK_PROXY_PROTOCOLS)[number];

export const PROXY_PROTOCOLS: NetworkProxyProtocol[] = [...ADMIN_NETWORK_PROXY_PROTOCOLS];

export const DEFAULT_NO_PROXY = ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY;

/** What the page reads. There is no password field, by contract. */
export type NetworkProxyConfig = AdminConsoleNetworkProxyReadResult['config'];

/** What the page writes. `password` is write-only. */
export type NetworkProxyUpdate = AdminConsoleNetworkProxyConfigUpdate;

export type NetworkProxyTestResult = AdminConsoleNetworkProxyTestResult;

export type NetworkProxyTestInput = AdminConsoleNetworkProxyTestInput;

export const networkProxyService = {
  getConfig: async (): Promise<NetworkProxyConfig> =>
    (await adminConsoleService.getNetworkProxyConfig()).config,

  update: async (input: NetworkProxyUpdate): Promise<NetworkProxyConfig> =>
    (await adminConsoleService.updateNetworkProxyConfig(input)).config,

  test: async (input: NetworkProxyTestInput = {}): Promise<NetworkProxyTestResult> =>
    adminConsoleService.testNetworkProxyConnection(input),
};
