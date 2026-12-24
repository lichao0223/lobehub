import type { NasDirectoryEntry, NasSourceStatus } from '@lobechat/types';

import { createNasSourcesService } from '@/business/server/nas/nasSources';
import { withScopedPermission } from '@/business/server/trpc-middlewares/rbacPermission';
import { wsCompatProcedure } from '@/business/server/trpc-middlewares/workspaceAuth';
import { router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { createNasBindingService, type NasBindingPatch } from '@/server/services/nas/bindings';
import { scheduleNasSweep } from '@/server/services/nas/sweep';

import {
  nasBindingIdInputSchema,
  nasBindingInputSchema,
  nasBindingKnowledgeBaseInputSchema,
  nasBindingUpdateInputSchema,
  nasDirectoriesInputSchema,
} from './_schema/nas';

const nasProcedure = wsCompatProcedure.use(serverDatabase).use(({ ctx, next }) =>
  next({
    ctx: {
      nasBindingService: createNasBindingService(
        ctx.serverDB,
        ctx.userId,
        ctx.workspaceId ?? undefined,
      ),
      nasSourcesService: createNasSourcesService(ctx.serverDB, ctx.userId),
    },
  }),
);

const nasWriteProcedure = nasProcedure.use(withScopedPermission('knowledge_base:update'));

export const nasRouter = router({
  createNasBinding: nasWriteProcedure
    .input(nasBindingInputSchema)
    .mutation(async ({ ctx, input }) => {
      const binding = await ctx.nasBindingService.createBinding(input);
      scheduleNasSweep();
      return binding;
    }),

  deleteNasBinding: nasWriteProcedure
    .input(nasBindingIdInputSchema)
    .mutation(({ ctx, input }) => ctx.nasBindingService.deleteBinding(input.id)),

  listNasBindings: nasProcedure
    .input(nasBindingKnowledgeBaseInputSchema)
    .query(({ ctx, input }) => ctx.nasBindingService.listBindings(input.knowledgeBaseId)),

  listNasDirectories: nasWriteProcedure
    .input(nasDirectoriesInputSchema)
    .query(async ({ ctx, input }): Promise<{ entries: NasDirectoryEntry[] }> => {
      const { knowledgeBaseId, ...listing } = input;
      await ctx.nasBindingService.assertKnowledgeBaseAccess(knowledgeBaseId);
      return ctx.nasSourcesService.listDirectories({ ...listing, withinBasePath: true });
    }),

  listNasSources: nasProcedure.query(
    async ({
      ctx,
    }): Promise<
      Array<{
        basePath: string;
        host: string;
        id: string;
        name: string;
        share: string;
        status: NasSourceStatus;
      }>
    > => {
      const sources = await ctx.nasSourcesService.listSources();
      return sources.map(({ basePath, host, id, name, share, status }) => ({
        basePath,
        host,
        id,
        name,
        share,
        status,
      }));
    },
  ),

  pauseNasBinding: nasWriteProcedure
    .input(nasBindingIdInputSchema)
    .mutation(({ ctx, input }) => ctx.nasBindingService.pauseBinding(input.id)),

  resumeNasBinding: nasWriteProcedure
    .input(nasBindingIdInputSchema)
    .mutation(({ ctx, input }) => ctx.nasBindingService.resumeBinding(input.id)),

  syncNasBindingNow: nasWriteProcedure
    .input(nasBindingIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      const binding = await ctx.nasBindingService.syncNow(input.id);
      scheduleNasSweep();
      return binding;
    }),

  updateNasBinding: nasWriteProcedure
    .input(nasBindingIdInputSchema.and(nasBindingUpdateInputSchema))
    .mutation(({ ctx, input }) => {
      const { id, ...patch } = input;
      return ctx.nasBindingService.updateBinding(id, patch as NasBindingPatch);
    }),
});
