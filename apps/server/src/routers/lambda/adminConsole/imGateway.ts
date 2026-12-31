import { z } from 'zod';

import { createAdminConsoleImGatewayService } from '@/business/server/adminConsole/imGateway';
import { adminProcedure } from '@/business/server/adminConsole/permissions';
import { router } from '@/libs/trpc/lambda';

/** The callback write shape; the service owns the three field rules. */
const saveCallbackInput = z.object({
  keyId: z.string(),
  secret: z.string().optional(),
  url: z.string(),
});

/**
 * IM gateway settings (Yufeng IM server): the service token the IM server calls
 * OpenAPI with, and the callback receiver the Hub POSTs run-end events to.
 *
 * `get` returns `{ configured, maskedToken }` and never the plaintext.
 * `generate` creates a 32-byte base64url token and also serves as reset: the
 * stored value is replaced, so the previous token stops working immediately.
 * The plaintext in its response is the one and only time the admin sees it.
 * `getCallback` / `saveCallback` are the callback card: the stored target with
 * the secret masked plus the newest delivery attempt.
 */
export const adminImGatewayRouter = router({
  generate: adminProcedure.mutation(({ ctx }) =>
    createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).generateToken(),
  ),

  get: adminProcedure.query(({ ctx }) =>
    createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).getStatus(),
  ),

  getCallback: adminProcedure.query(({ ctx }) =>
    createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).getCallbackStatus(),
  ),

  saveCallback: adminProcedure
    .input(saveCallbackInput)
    .mutation(({ ctx, input }) =>
      createAdminConsoleImGatewayService(ctx.serverDB, ctx.adminUserId).saveCallback(input),
    ),
});
