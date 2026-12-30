import { createAdminConsoleImGatewayService } from '@/business/server/adminConsole/imGateway';
import { adminProcedure } from '@/business/server/adminConsole/permissions';
import { router } from '@/libs/trpc/lambda';

/**
 * IM gateway service token (Yufeng IM server).
 *
 * `get` returns `{ configured, maskedToken }` and never the plaintext.
 * `generate` creates a 32-byte base64url token and also serves as reset: the
 * stored value is replaced, so the previous token stops working immediately.
 * The plaintext in its response is the one and only time the admin sees it.
 */
export const adminImGatewayRouter = router({
  generate: adminProcedure.mutation(({ ctx }) =>
    createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).generateToken(),
  ),

  get: adminProcedure.query(({ ctx }) =>
    createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).getStatus(),
  ),
});
