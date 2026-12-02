import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { withScopedPermission } from '@/business/server/trpc-middlewares/rbacPermission';
import { wsCompatProcedure } from '@/business/server/trpc-middlewares/workspaceAuth';
import { router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';
import { SkillImportError } from '@/server/services/skill';
import { SkillHubClient } from '@/server/services/skillHub/client';
import { getSkillHubConfig } from '@/server/services/skillHub/config';
import { SkillHubError } from '@/server/services/skillHub/errors';
import { SkillHubInstaller } from '@/server/services/skillHub/installer';

/**
 * SkillHub = the company-internal ClawHub registry.
 *
 * The whole feature is env-driven: with no `SKILLHUB_*` variable set,
 * `getStatus` reports `enabled: false` and the UI hides the tab. Every other
 * procedure then answers `PRECONDITION_FAILED` rather than pretending to be empty.
 *
 * The contract below is frozen with the store UI (T-155b); handlers return the
 * bare DTOs of `@lobechat/types` instead of the `{ data, success }` envelope.
 */

const SKILLHUB_STATUS_CODE = {
  LIMIT_EXCEEDED: 'BAD_REQUEST',
  NOT_CONFIGURED: 'PRECONDITION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UPSTREAM_ERROR: 'BAD_GATEWAY',
  INVALID_RESPONSE: 'BAD_GATEWAY',
} as const;

const SKILL_IMPORT_STATUS_CODE = {
  CONFLICT: 'CONFLICT',
  DOWNLOAD_FAILED: 'BAD_GATEWAY',
  FILE_NOT_FOUND: 'NOT_FOUND',
  FORBIDDEN: 'FORBIDDEN',
  GITHUB_ACCESS: 'NOT_FOUND',
  CONNECT_GITHUB: 'PRECONDITION_FAILED',
  INVALID_URL: 'BAD_REQUEST',
  NOT_FOUND: 'NOT_FOUND',
} as const;

const toTRPCError = (error: unknown): never => {
  if (error instanceof TRPCError) throw error;

  if (error instanceof SkillHubError) {
    throw new TRPCError({
      code: SKILLHUB_STATUS_CODE[error.code],
      message: error.message,
    });
  }

  // The installer persists through the shared skill model, so it reports the
  // same conflicts / permission failures as a ZIP or GitHub import.
  if (error instanceof SkillImportError) {
    throw new TRPCError({
      code: SKILL_IMPORT_STATUS_CODE[error.code],
      message: error.message,
    });
  }

  throw error;
};

const skillHubProcedure = wsCompatProcedure.use(serverDatabase).use((opts) => {
  const skillHubConfig = getSkillHubConfig();

  return opts.next({
    ctx: {
      skillHubClient: new SkillHubClient(skillHubConfig),
      skillHubConfig,
    },
  });
});

/**
 * Installing writes into the caller's skill library, so it takes the same gate
 * as `agentSkills` writes (`agent:update` through workspace RBAC): viewers are
 * refused, members and owners install. Personal mode stays unrestricted.
 */
const skillHubWriteProcedure = skillHubProcedure
  .use(withScopedPermission('agent:update'))
  .use((opts) => {
    const { ctx } = opts;

    return opts.next({
      ctx: {
        // Built after the RBAC middleware so the importer-level overwrite rule
        // sees the resolved workspace role.
        skillHubInstaller: new SkillHubInstaller(
          ctx.serverDB,
          ctx.userId,
          ctx.workspaceId ?? undefined,
          ctx.skillHubClient,
          ctx.skillHubConfig,
          { workspaceRole: (ctx as { workspaceRole?: string }).workspaceRole },
        ),
      },
    });
  });

const listSkillsInput = z.object({
  cursor: z.string().optional(),
  dir: z.string().optional(),
  label: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  sort: z.string().optional(),
});

const searchSkillsInput = z.object({
  label: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  query: z.string().min(1),
});

const getSkillDetailInput = z.object({
  slug: z.string().min(1),
  version: z.string().min(1).optional(),
});

const installSkillInput = z.object({
  overwrite: z.boolean().optional(),
  slug: z.string().min(1),
  version: z.string().min(1).optional(),
});

export const skillHubRouter = router({
  /** Env gate for the store UI: false hides the SkillHub tab entirely. */
  getStatus: skillHubProcedure.query(async ({ ctx }) => ({
    enabled: ctx.skillHubConfig.enabled,
    ...(ctx.skillHubConfig.siteUrl && { siteUrl: ctx.skillHubConfig.siteUrl }),
  })),

  listSkills: skillHubProcedure.input(listSkillsInput).query(async ({ ctx, input }) => {
    try {
      return await ctx.skillHubClient.listSkills(input);
    } catch (error) {
      toTRPCError(error);
    }
  }),

  searchSkills: skillHubProcedure.input(searchSkillsInput).query(async ({ ctx, input }) => {
    try {
      return await ctx.skillHubClient.searchSkills(input);
    } catch (error) {
      toTRPCError(error);
    }
  }),

  listLabels: skillHubProcedure.query(async ({ ctx }) => {
    try {
      return { items: await ctx.skillHubClient.listLabels() };
    } catch (error) {
      toTRPCError(error);
    }
  }),

  getSkillDetail: skillHubProcedure.input(getSkillDetailInput).query(async ({ ctx, input }) => {
    try {
      return await ctx.skillHubClient.getSkillDetail(input.slug, input.version);
    } catch (error) {
      toTRPCError(error);
    }
  }),

  installSkill: skillHubWriteProcedure.input(installSkillInput).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.skillHubInstaller.install(input);
    } catch (error) {
      toTRPCError(error);
    }
  }),
});
