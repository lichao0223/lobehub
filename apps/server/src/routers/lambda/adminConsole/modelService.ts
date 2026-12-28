import { type AdminConsoleAiConfigUpdate, COMPANY_MODEL_CAPABILITIES } from '@lobechat/types';
import {
  AiModelReasoningEffortSettingsSchema,
  AiModelTypeSchema,
  ExtendParamsTypeSchema,
} from 'model-bank';
import { z } from 'zod';

import { createAdminConsoleModelCatalogService } from '@/business/server/adminConsole/modelCatalog';
import { createAdminConsoleModelService } from '@/business/server/adminConsole/modelService';
import { adminProcedure } from '@/business/server/adminConsole/permissions';

/**
 * Admin console model service endpoints (CUST-008 §7).
 *
 * Both procedures run on `adminProcedure`; the service only ever returns the
 * key's last 4 characters, never its ciphertext or plaintext.
 */

const companyModelSchema = z.object({
  capabilities: z.array(z.enum(COMPANY_MODEL_CAPABILITIES)).max(3).optional(),
  contextWindowTokens: z.number().int().positive().optional(),
  family: z.string().trim().min(1).max(64).optional(),
  id: z.string().trim().min(1).max(200),
  maxOutput: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(200),
  open: z.boolean(),
  removedAt: z.string().datetime({ offset: true }).optional(),
  // Reuses the card schema, so unordered or out-of-range levels are rejected
  // here instead of reaching every user's reasoning-effort control. Extend
  // params are the catalog default; a user's own row still wins over them.
  settings: z
    .object({
      extendParams: ExtendParamsTypeSchema.array().optional(),
      reasoningEffort: AiModelReasoningEffortSettingsSchema.optional(),
    })
    .optional(),
  source: z.enum(['sync', 'manual']),
  pending: z.boolean().optional(),
  type: AiModelTypeSchema,
  // Shape is checked per type in `validateCompanyModels`, which owns the
  // MetaSchema for each generation type; here it only has to survive the wire.
  parameters: z.record(z.string(), z.unknown()).optional(),
});

const defaultsSchema = z.object({
  chat: z.string().trim().min(1).max(200).optional(),
  embedding: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  verify: z.string().trim().min(1).max(200).optional(),
});

const updateInputSchema = z.object({
  apiKey: z.string().trim().min(8).max(4096).optional(),
  baseURL: z.string().trim().min(1).max(2048).optional(),
  defaults: defaultsSchema.optional(),
  enabled: z.boolean(),
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  models: z.array(companyModelSchema).max(500).optional(),
});

export const adminModelServiceProcedures = {
  getModelServiceConfig: adminProcedure.query(({ ctx }) =>
    createAdminConsoleModelService(ctx.serverDB, ctx.adminUserId).getConfig(),
  ),

  updateModelServiceConfig: adminProcedure
    .input(updateInputSchema)
    .mutation(({ ctx, input }) =>
      createAdminConsoleModelService(ctx.serverDB, ctx.adminUserId).updateConfig(
        input as AdminConsoleAiConfigUpdate,
      ),
    ),

  /** Probe the saved endpoint + key once; records the outcome in `lastTest`. */
  testModelServiceConnection: adminProcedure.mutation(({ ctx }) =>
    createAdminConsoleModelCatalogService(ctx.serverDB, ctx.adminUserId).testConnection(),
  ),

  /** Diff upstream against the stored catalog; only `apply: true` writes. */
  refreshModelCatalog: adminProcedure
    .input(
      z.object({
        apply: z.boolean().default(false),
        /** Row version the admin read; omit to lock on the version read here. */
        expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      createAdminConsoleModelCatalogService(ctx.serverDB, ctx.adminUserId).refreshCatalog(input),
    ),
};
