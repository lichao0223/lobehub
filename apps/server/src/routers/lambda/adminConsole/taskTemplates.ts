import { TASK_TEMPLATE_CATEGORIES, TASK_TEMPLATE_ICONS } from '@lobechat/const';
import { z } from 'zod';

import { adminProcedure } from '@/business/server/adminConsole/permissions';
import {
  createAdminConsoleTaskTemplateService,
  readTaskTemplateConfig,
} from '@/business/server/adminConsole/taskTemplates';

/**
 * Admin console task template endpoints.
 *
 * The wire shape is deliberately loose (strings, not const enums): the service
 * owns validation so the admin page gets one message per rule instead of a
 * stack of Zod issues, and so the same rules run when a stored row is re-read.
 */

const connectorSchema = z.object({
  identifier: z.string().trim().min(1).max(200),
  required: z.boolean(),
  source: z.enum(['composio', 'lobehub']),
});

const templateSchema = z.object({
  category: z.enum(TASK_TEMPLATE_CATEGORIES),
  connectors: z.array(connectorSchema).max(20),
  cronPattern: z.string().trim().min(1).max(120),
  description: z.string().max(500),
  icon: z.enum(TASK_TEMPLATE_ICONS).optional(),
  // A new row arrives without an id (or as `0`); the service assigns the next
  // one. Everything else keeps the id it was sent with.
  id: z.number().int().min(0).optional(),
  identifier: z.string().trim().min(1).max(200),
  instruction: z.string().max(4000),
  interests: z.array(z.string().trim().max(64)).max(32),
  title: z.string().trim().min(1).max(200),
});

const updateInputSchema = z.object({
  enabled: z.boolean(),
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  items: z.array(templateSchema).max(200),
});

export const adminTaskTemplateProcedures = {
  getTaskTemplateConfig: adminProcedure.query(({ ctx }) => readTaskTemplateConfig(ctx.serverDB)),

  updateTaskTemplateConfig: adminProcedure
    .input(updateInputSchema)
    .mutation(({ ctx, input }) =>
      createAdminConsoleTaskTemplateService(ctx.serverDB, ctx.adminUserId).updateConfig(input),
    ),
};
