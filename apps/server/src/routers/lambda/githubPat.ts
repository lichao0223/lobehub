import { TRPCError } from '@trpc/server';
import debug from 'debug';
import { z } from 'zod';

import { wsCompatProcedure } from '@/business/server/trpc-middlewares/workspaceAuth';
import { router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { GitHubPatService, PatConnectError } from '@/server/services/scm/github/pat';

const log = debug('lobe-server:router:github-pat');

/**
 * A token as this form may receive it. Length bounds cover both shapes GitHub
 * issues (`ghp_…`, 40 chars; `github_pat_…`, ~93) with room for the OAuth and
 * deployment tokens a self-hosted proxy may hand out; control characters are
 * refused because they can only be a paste accident and would corrupt a header
 * or a git config line.
 */
const tokenInput = z
  .string()
  .trim()
  .min(8)
  .max(512)
  .refine(
    (value) =>
      ![...value].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ),
  );

/**
 * GitHub over a Personal access token, for deployments that cannot host a
 * GitHub App (an intranet with no public callback address).
 *
 * Personal-scope only: a token is the person's own credential and a workspace
 * member's connector page never acts with another member's token.
 *
 * Status carries `{ connected, login, updatedAt }` and nothing else — the
 * token never leaves the server, not even to the person who typed it.
 */
export const githubPatRouter = router({
  /** Verify the token with GitHub, then store it encrypted. */
  connect: wsCompatProcedure
    .use(serverDatabase)
    .input(z.object({ token: tokenInput }))
    .mutation(async ({ ctx, input }) => {
      const service = new GitHubPatService(ctx.serverDB, ctx.userId);
      try {
        return await service.connect(input.token);
      } catch (error) {
        throw toTrpcError(error);
      }
    }),

  disconnect: wsCompatProcedure.use(serverDatabase).mutation(async ({ ctx }) => {
    await new GitHubPatService(ctx.serverDB, ctx.userId).disconnect();
  }),

  /** What the connector page renders: who is connected and when the token last changed. */
  status: wsCompatProcedure
    .use(serverDatabase)
    .query(async ({ ctx }) => new GitHubPatService(ctx.serverDB, ctx.userId).status()),
});

const toTrpcError = (error: unknown): unknown => {
  if (!(error instanceof PatConnectError)) return error;

  // The codes are stable strings; the page turns each into readable copy.
  if (error.reason === 'identityTaken')
    return new TRPCError({ code: 'CONFLICT', message: error.message });
  if (error.reason === 'network')
    return new TRPCError({ cause: error, code: 'BAD_GATEWAY', message: error.message });

  log('a GitHub token was refused by GitHub');
  return new TRPCError({ code: 'BAD_REQUEST', message: error.message });
};

export type GithubPatRouter = typeof githubPatRouter;
