import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { wsCompatProcedure } from '@/business/server/trpc-middlewares/workspaceAuth';
import { authedProcedure, mergeRouters, router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { FileService } from '@/server/services/file';
import { buildTfsAgentContext } from '@/server/services/tfs/agentContext';
import { TfsAttachmentsService } from '@/server/services/tfs/attachments';
import { TfsConnectionService } from '@/server/services/tfs/connection';
import { TfsRequestError } from '@/server/services/tfs/transport';
import { hasControlCharacter, tfsSegment } from '@/server/services/tfs/workItemGuard';
import { TfsWorkItemsService } from '@/server/services/tfs/workItems';

import { assertCanViewTopicTargets } from './_helpers/conversationResourceGuard';
import { assertCreatorTopicTargets } from './_helpers/shareVisitorTargetGuard';
import { tfsGitRouter } from './tfsGit';

const segment = tfsSegment;
const projectInput = z.object({ project: segment });
const id = z.number().int().positive();
const cursor = z.string().max(1024).optional();

/** Identity fields arrive as `{ displayName, uniqueName }` after normalisation. */
const displayName = (value: unknown) => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const { displayName: name, uniqueName } = value as Record<string, unknown>;
    if (typeof name === 'string') return name;
    if (typeof uniqueName === 'string') return uniqueName;
  }
  return undefined;
};
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

const tfsProcedure = authedProcedure.use(serverDatabase).use(async ({ ctx, next }) => {
  const result = await next({ ctx: { tfs: new TfsConnectionService(ctx.serverDB, ctx.userId) } });
  if (result.ok || result.error.code !== 'INTERNAL_SERVER_ERROR') return result;
  const error = result.error.cause;
  if (error instanceof TfsRequestError) {
    throw new TRPCError({
      code:
        error.status === 401
          ? 'BAD_REQUEST'
          : error.status === 403
            ? 'FORBIDDEN'
            : error.status === 404
              ? 'NOT_FOUND'
              : 'BAD_GATEWAY',
      message: error.message,
    });
  }
  throw new TRPCError({ code: 'BAD_GATEWAY', message: 'TFS_REQUEST_FAILED' });
});

const tfsReadRouter = router({
  agentContext: wsCompatProcedure
    .use(serverDatabase)
    .input(z.object({ topicId: z.string().min(1).max(255) }))
    .query(async ({ ctx, input }) => {
      const deps = {
        db: ctx.serverDB,
        userId: ctx.userId,
        workspaceId: ctx.workspaceId ?? undefined,
      };
      await assertCreatorTopicTargets(deps, [input.topicId]);
      await assertCanViewTopicTargets(deps, [input.topicId]);
      return buildTfsAgentContext(deps, input);
    }),
  branches: tfsProcedure
    .input(projectInput.extend({ cursor, repository: segment }))
    .query(async ({ ctx, input }) =>
      (await ctx.tfs.client()).branches(input.project, input.repository, input.cursor),
    ),
  browse: tfsProcedure
    .input(
      projectInput.extend({
        cursor,
        kind: z.enum(['prs', 'builds', 'releases', 'tfvc']),
        path: z.string().max(2000).optional(),
        repository: segment.optional(),
        version: id.optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      if (input.kind === 'prs' && input.cursor && !/^\d{1,9}$/.test(input.cursor))
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid cursor' });
      return (await ctx.tfs.client()).browse(input);
    }),
  connect: tfsProcedure
    .input(
      z
        .object({
          authType: z.enum(['ntlm', 'pat']),
          secret: z
            .string()
            .min(1)
            .max(4096)
            .refine((s) => !hasControlCharacter(s) && !s.includes('\n') && !s.includes('\r')),
          username: z
            .string()
            .trim()
            .max(255)
            .refine(
              (s) =>
                !hasControlCharacter(s) &&
                !s.includes('\n') &&
                !s.includes('\r') &&
                !s.includes(':'),
            ),
        })
        .refine((v) => v.authType === 'pat' || v.username.length > 0),
    )
    .mutation(({ ctx, input }) => ctx.tfs.connect(input)),
  detail: tfsProcedure
    .input(
      projectInput.extend({
        id,
        kind: z.enum(['prs', 'builds', 'releases']),
        repository: segment.optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      (await ctx.tfs.client()).detail(input.project, input.kind, input.id, input.repository),
    ),
  disconnect: tfsProcedure.mutation(({ ctx }) => ctx.tfs.disconnect()),
  log: tfsProcedure
    .input(
      projectInput.extend({
        buildId: id,
        logId: id,
        startLine: z.number().int().min(0).max(10_000_000),
      }),
    )
    .query(async ({ ctx, input }) =>
      (await ctx.tfs.client()).log(input.project, input.buildId, input.logId, input.startLine),
    ),
  projects: tfsProcedure
    .input(z.object({ cursor }).optional())
    .query(async ({ ctx, input }) => (await ctx.tfs.client()).projects(input?.cursor)),
  repositories: tfsProcedure
    .input(projectInput)
    .query(async ({ ctx, input }) => (await ctx.tfs.client()).repositories(input.project)),
  resolveRepository: tfsProcedure
    .input(z.object({ url: z.string().url().max(2000) }))
    .query(async ({ ctx, input }) => (await ctx.tfs.client()).resolveRepository(input.url)),
  status: tfsProcedure.query(({ ctx }) => ctx.tfs.status()),
  resources: tfsProcedure
    .input(
      z.object({
        project: segment,
        search: z.string().trim().max(255).optional(),
        top: z.number().int().min(1).max(100).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const client = await ctx.tfs.client();
      const { items, truncated } = await new TfsWorkItemsService(client).resources(input);
      return {
        items: items.map((item) => ({
          acceptanceCriteria: text(item.fields['Microsoft.VSTS.Common.AcceptanceCriteria']),
          areaPath: text(item.fields['System.AreaPath']),
          assignedTo: displayName(item.fields['System.AssignedTo']),
          description: text(item.fields['System.Description']),
          id: item.id,
          iterationPath: text(item.fields['System.IterationPath']),
          state: text(item.fields['System.State']),
          workItemType: text(item.fields['System.WorkItemType']),
          title: text(item.fields['System.Title']),
        })),
        truncated,
      };
    }),
  /** The files attached to one work item: documents as text, images as stored files. */
  userStoryAttachments: tfsProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const client = await ctx.tfs.client();
    const workItems = new TfsWorkItemsService(client);
    return {
      items: await new TfsAttachmentsService(client, workItems, {
        fileService: new FileService(ctx.serverDB, ctx.userId, ctx.workspaceId ?? undefined),
        userId: ctx.userId,
        workspaceId: ctx.workspaceId ?? undefined,
      }).read(input.id),
    };
  }),
  tfvcFile: tfsProcedure
    .input(projectInput.extend({ path: z.string().min(3).max(2000), version: id }))
    .query(async ({ ctx, input }) =>
      (await ctx.tfs.client()).tfvcFile(input.project, input.path, input.version),
    ),
});

export const tfsRouter = mergeRouters(tfsReadRouter, tfsGitRouter);
