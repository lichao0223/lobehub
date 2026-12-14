import type { AdminConsoleNetworkProxyConfigUpdate } from '@lobechat/types';

import { createAdminConsoleNetworkProxyService } from '@/business/server/adminConsole/networkProxy';
import { adminProcedure } from '@/business/server/adminConsole/permissions';

import {
  networkProxyTestInputSchema,
  networkProxyUpdateInputSchema,
} from '../_schema/networkProxy';

/**
 * Global git proxy endpoints (CUST-026).
 *
 * Three procedures, all `adminProcedure`: read, write, and a real probe. The
 * read's return type has no password field — only `credentialConfigured` and
 * `credentialUpdatedAt` — and the write is the only place a plaintext password
 * is accepted on the wire. The proxy URL that carries the password is produced
 * by `resolveGitProxy()` for the git injection points and is never reachable
 * from here.
 */

export const adminNetworkProxyProcedures = {
  /** What the page paints: the stored config, never the credential. */
  getNetworkProxyConfig: adminProcedure.query(({ ctx }) =>
    createAdminConsoleNetworkProxyService(ctx.serverDB, ctx.adminUserId).getConfig(),
  ),

  updateNetworkProxyConfig: adminProcedure
    .input(networkProxyUpdateInputSchema)
    .mutation(({ ctx, input }) =>
      createAdminConsoleNetworkProxyService(ctx.serverDB, ctx.adminUserId).updateConfig(
        input as AdminConsoleNetworkProxyConfigUpdate,
      ),
    ),

  /**
   * Probe the route once. Saves nothing and never throws on an unreachable
   * proxy — a failure is the answer, and it must not block a save.
   */
  testNetworkProxyConnection: adminProcedure
    .input(networkProxyTestInputSchema.optional())
    .mutation(({ ctx, input }) =>
      createAdminConsoleNetworkProxyService(ctx.serverDB, ctx.adminUserId).testConnection(
        input ?? {},
      ),
    ),
};
