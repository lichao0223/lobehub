import { adminProcedure } from '@/business/server/adminConsole/permissions';
import { createNasSourcesService } from '@/business/server/nas/nasSources';

import {
  nasSourceCreateInputSchema,
  nasSourceDirectoriesInputSchema,
  nasSourceIdInputSchema,
  nasSourceTestInputSchema,
  nasSourceUpdateInputSchema,
} from '../_schema/nas';

export const adminNasSourceProcedures = {
  createNasSource: adminProcedure
    .input(nasSourceCreateInputSchema)
    .mutation(({ ctx, input }) =>
      createNasSourcesService(ctx.serverDB, ctx.adminUserId).createSource(input),
    ),

  deleteNasSource: adminProcedure
    .input(nasSourceIdInputSchema)
    .mutation(({ ctx, input }) =>
      createNasSourcesService(ctx.serverDB, ctx.adminUserId).deleteSource(input.id),
    ),

  getNasSourceDeleteImpact: adminProcedure
    .input(nasSourceIdInputSchema)
    .query(({ ctx, input }) =>
      createNasSourcesService(ctx.serverDB, ctx.adminUserId).getDeleteImpact(input.id),
    ),

  listNasDirectories: adminProcedure
    .input(nasSourceDirectoriesInputSchema)
    .query(({ ctx, input }) =>
      createNasSourcesService(ctx.serverDB, ctx.adminUserId).listDirectories(input),
    ),

  listNasSources: adminProcedure.query(({ ctx }) =>
    createNasSourcesService(ctx.serverDB, ctx.adminUserId).listSources(),
  ),

  testNasSourceConnection: adminProcedure
    .input(nasSourceTestInputSchema)
    .mutation(({ ctx, input }) =>
      createNasSourcesService(ctx.serverDB, ctx.adminUserId).testConnection({
        draft: input.draft,
        id: input.id,
      }),
    ),

  updateNasSource: adminProcedure
    .input(nasSourceIdInputSchema.and(nasSourceUpdateInputSchema))
    .mutation(({ ctx, input }) => {
      const { id, ...source } = input;
      return createNasSourcesService(ctx.serverDB, ctx.adminUserId).updateSource(id, source);
    }),
};
