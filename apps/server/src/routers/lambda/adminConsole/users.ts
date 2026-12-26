import type { AdminUserBulkResult, AdminUserBulkSkipCode } from '@lobechat/types';
import { ADMIN_ROLES } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { adminProcedure } from '@/business/server/adminConsole/permissions';
import { deleteUserAccount } from '@/server/services/adminConsole/userDeletion';

const userId = z.string().min(1);

const targetInput = z.object({ userId });

/** Same ceiling as `listUsers.pageSize`: one page is one batch. */
const userIds = z.array(userId).min(1).max(100);

/** Model / service message → the code the page renders. Anything else is `UNKNOWN`. */
const SKIP_CODES: Record<string, AdminUserBulkSkipCode> = {
  ADMIN_PROTECTED: 'ADMIN_PROTECTED',
  AGENT_TRANSFER_PENDING: 'AGENT_TRANSFER_PENDING',
  LAST_ADMIN: 'LAST_ADMIN',
  SELF_LOCKOUT: 'SELF_LOCKOUT',
  USER_NOT_FOUND: 'NOT_FOUND',
};

const skipCode = (error: unknown): AdminUserBulkSkipCode =>
  (error instanceof Error ? SKIP_CODES[error.message] : undefined) ?? 'UNKNOWN';

/**
 * Run one row at a time, never as one transaction (CUST-008 bulk actions).
 * A failure is that row's answer: it lands in `skipped` with a stable code and
 * the rest of the batch still runs. Guards live in the model, so this only
 * translates their TRPCError messages.
 */
const runBulk = async (
  targets: string[],
  runOne: (target: string) => Promise<unknown>,
): Promise<AdminUserBulkResult> => {
  const result: AdminUserBulkResult = { skipped: [], succeeded: [] };

  for (const target of targets) {
    try {
      await runOne(target);
      result.succeeded.push(target);
    } catch (error) {
      const code = skipCode(error);
      if (code === 'UNKNOWN') console.error('[admin:bulk-user-action] failed', error);
      result.skipped.push({ code, userId: target });
    }
  }

  return result;
};

const protectedAdmin = () => new TRPCError({ code: 'CONFLICT', message: 'ADMIN_PROTECTED' });

export const adminUserProcedures = {
  listUsers: adminProcedure
    .input(
      z
        .object({
          page: z.number().int().min(1).optional(),
          pageSize: z.number().int().min(1).max(100).optional(),
          q: z.string().trim().max(100).optional(),
          role: z.enum(['admin', 'user']).optional(),
          status: z.enum(['active', 'banned']).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => ctx.adminModel.listUsers(input ?? {})),

  getUser: adminProcedure.input(targetInput).query(async ({ ctx, input }) => {
    const user = await ctx.adminModel.getUser(input.userId);
    if (!user) throw new TRPCError({ code: 'NOT_FOUND', message: 'USER_NOT_FOUND' });
    return user;
  }),

  /**
   * Resolve the feature-gate exception list (user ids only) to identities so the
   * drawer can show who is on it. Ids whose account was deleted come back
   * missing; the drawer keeps showing them by id so they stay removable.
   */
  getUsersByIds: adminProcedure
    .input(z.object({ ids: z.array(z.string().min(1)).max(500) }))
    .query(({ ctx, input }) => ctx.adminModel.findUsersByIds(input.ids)),

  setUserRole: adminProcedure
    .input(z.object({ role: z.enum(ADMIN_ROLES), userId }))
    .mutation(({ ctx, input }) => ctx.adminModel.setRole(input.userId, input.role)),

  banUser: adminProcedure
    .input(
      z.object({
        expiresAt: z.coerce.date().optional(),
        reason: z.string().trim().min(1).max(500),
        userId,
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.adminModel.banUser(input.userId, input.reason, input.expiresAt),
    ),

  unbanUser: adminProcedure
    .input(targetInput)
    .mutation(({ ctx, input }) => ctx.adminModel.unbanUser(input.userId)),

  revokeUserSessions: adminProcedure.input(targetInput).mutation(async ({ ctx, input }) => ({
    count: await ctx.adminModel.revokeSessions(input.userId),
  })),

  /**
   * Physical delete (CUST-008). The account row and everything that cascades
   * from it are removed, so the same email / SSO subject can register again.
   * The model refuses self and any admin target (`SELF_LOCKOUT`,
   * `ADMIN_PROTECTED`).
   */
  deleteUser: adminProcedure
    .input(targetInput)
    .mutation(({ ctx, input }) => deleteUserAccount(ctx.serverDB, ctx.adminUserId, input.userId)),

  /**
   * Bulk ban (CUST-008). Same single-row implementation as `banUser`, one row
   * at a time: a partly failed batch is a normal answer, not an error.
   *
   * The role check is the server-side backstop — the model only protects the
   * LAST admin from being banned, the page must not be trusted to have excluded
   * every admin itself.
   */
  bulkBanUsers: adminProcedure
    .input(
      z.object({
        expiresAt: z.coerce.date().optional(),
        reason: z.string().trim().min(1).max(500),
        userIds,
      }),
    )
    .mutation(({ ctx, input }) =>
      runBulk(input.userIds, async (target) => {
        // Self is left to the model so it answers SELF_LOCKOUT, not ADMIN_PROTECTED.
        if (target !== ctx.adminUserId && (await ctx.adminModel.getRole(target)) === 'admin') {
          throw protectedAdmin();
        }
        return ctx.adminModel.banUser(target, input.reason, input.expiresAt);
      }),
    ),

  /** Bulk unban: reversible, so no extra guard. Unbanning an active account is a no-op. */
  bulkUnbanUsers: adminProcedure
    .input(z.object({ userIds }))
    .mutation(({ ctx, input }) =>
      runBulk(input.userIds, (target) => ctx.adminModel.unbanUser(target)),
    ),

  /**
   * Bulk delete: also one row at a time, so each row keeps its own file
   * snapshot. `deleteUserAccount` already refuses self and any admin target,
   * so no extra check here.
   */
  bulkDeleteUsers: adminProcedure
    .input(z.object({ userIds }))
    .mutation(({ ctx, input }) =>
      runBulk(input.userIds, (target) => deleteUserAccount(ctx.serverDB, ctx.adminUserId, target)),
    ),
};
