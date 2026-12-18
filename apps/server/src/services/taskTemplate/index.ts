import { createHash } from 'node:crypto';

import type { TaskTemplate, TaskTemplateConnector } from '@lobechat/const';
import {
  getComposioAppByIdentifier,
  getLobehubConnectorProviderById,
  INTEREST_AREA_KEYS,
  TASK_TEMPLATE_CATEGORIES,
  TASK_TEMPLATE_ICONS,
  TASK_TEMPLATE_RECOMMEND_COUNT,
  TASK_TEMPLATE_RECOMMEND_MAX_COUNT,
} from '@lobechat/const';
import type { LobeChatDatabase } from '@lobechat/database';
import { z } from 'zod';

import {
  isSupportedTaskTemplateCronPattern,
  readTaskTemplates,
} from '@/business/server/adminConsole/taskTemplates';
import { UserModel } from '@/database/models/user';
import { appEnv } from '@/envs/app';
import { isTrustedClientEnabled } from '@/libs/trusted-client';
import { MarketService } from '@/server/services/market';

const clampRecommendationCount = (count?: number) =>
  Math.min(Math.max(1, count ?? TASK_TEMPLATE_RECOMMEND_COUNT), TASK_TEMPLATE_RECOMMEND_MAX_COUNT);

const getInstanceSeedScope = () =>
  process.env.VERCEL_PROJECT_ID || process.env.VERCEL_PROJECT_PRODUCTION_URL || appEnv.APP_URL;

export const createTaskTemplateRecommendationSeedKey = (
  userId: string,
  instanceSeedScope = getInstanceSeedScope(),
) =>
  createHash('sha256')
    .update(`task-template-recommendation:v1:${instanceSeedScope}:${userId}`)
    .digest('base64url');

const taskTemplateConnectorSchema: z.ZodType<TaskTemplateConnector> = z
  .object({
    identifier: z.string(),
    required: z.boolean(),
    source: z.enum(['composio', 'lobehub']),
  })
  .refine(
    (connector) =>
      connector.source === 'lobehub'
        ? !!getLobehubConnectorProviderById(connector.identifier)
        : !!getComposioAppByIdentifier(connector.identifier),
    { message: 'Unknown task template connector' },
  );

const taskTemplateSchema: z.ZodType<TaskTemplate> = z.object({
  category: z.enum(TASK_TEMPLATE_CATEGORIES),
  connectors: z.array(taskTemplateConnectorSchema),
  cronPattern: z.string().refine(isSupportedTaskTemplateCronPattern, {
    message: 'Unsupported task template cron pattern',
  }),
  description: z.string(),
  icon: z.enum(TASK_TEMPLATE_ICONS).optional(),
  id: z.number().int(),
  identifier: z.string(),
  instruction: z.string(),
  interests: z.array(z.enum(INTEREST_AREA_KEYS)),
  title: z.string(),
});

const taskTemplateRecommendationEnvelopeSchema = z.object({
  items: z.array(z.unknown()),
});

const parseTaskTemplateRecommendations = (value: unknown): TaskTemplate[] => {
  const envelope = taskTemplateRecommendationEnvelopeSchema.safeParse(value);
  if (!envelope.success) {
    throw new Error('Market recommendations returned no items array');
  }

  const items = z.array(taskTemplateSchema).safeParse(envelope.data.items);
  if (!items.success) {
    throw new Error('Market recommendations returned malformed items');
  }

  return items.data;
};

export class TaskTemplateService {
  private marketService?: MarketService;

  constructor(
    private userId: string,
    private db?: LobeChatDatabase,
  ) {}

  private async getMarketService(): Promise<MarketService> {
    if (this.marketService) return this.marketService;

    let accessToken: string | undefined;
    if (this.db) {
      try {
        const userModel = new UserModel(this.db, this.userId);
        const settings = await userModel.getUserSettings();
        accessToken = (settings?.market as any)?.accessToken;
      } catch {
        // non-fatal — MarketService will fall back to trustedClientToken
      }
    }

    this.marketService = new MarketService({
      accessToken,
      userInfo: { userId: this.userId },
    });
    return this.marketService;
  }

  async listDailyRecommend(
    interestKeys: string[],
    options: {
      count?: number;
      excludeIds?: number[];
      locale?: string;
      refreshSeed?: string;
    } = {},
  ): Promise<TaskTemplate[]> {
    const adminItems = await this.getAdminTaskTemplates(options.count, options.excludeIds);
    if (adminItems) return adminItems;

    try {
      const marketService = await this.getMarketService();
      const result = await marketService.market.taskTemplates.getTaskTemplateRecommendations({
        count: clampRecommendationCount(options.count),
        excludeIds: options.excludeIds,
        interestKeys,
        locale: options.locale,
        refreshSeed: options.refreshSeed,
        ...(isTrustedClientEnabled()
          ? {}
          : { seedKey: createTaskTemplateRecommendationSeedKey(this.userId) }),
      });

      return parseTaskTemplateRecommendations(result);
    } catch (error) {
      console.error('[taskTemplate:listDailyRecommend] Market recommendations failed', error);
      throw error;
    }
  }

  /**
   * The administrator's own set, or `undefined` to use Market.
   *
   * Returns `[]` when the set is enabled but every item was dismissed: that is
   * a real answer ("nothing left today"), not a reason to fall back to Market
   * and show cards the administrator replaced.
   *
   * A read failure (no database, a row another build wrote, a transient DB
   * error) falls back to Market: the home page must never lose its whole
   * recommendation block because the console slice is unreadable.
   */
  private async getAdminTaskTemplates(
    count: number | undefined,
    excludeIds: number[] | undefined,
  ): Promise<TaskTemplate[] | undefined> {
    if (!this.db) return undefined;

    try {
      const config = await readTaskTemplates(this.db);

      if (!config.enabled || config.items.length === 0) return undefined;

      // Straight through in the administrator's order: no shuffling, no
      // per-user sampling, so what the console shows is what users get.
      const excluded = new Set(excludeIds ?? []);

      return config.items
        .filter((item) => !excluded.has(item.id))
        .slice(0, clampRecommendationCount(count));
    } catch (error) {
      console.error('[taskTemplate:listDailyRecommend] Admin templates unreadable', error);
      return undefined;
    }
  }
}
