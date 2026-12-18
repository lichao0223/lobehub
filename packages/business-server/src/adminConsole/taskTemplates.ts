import type { TaskTemplate, TaskTemplateConnector } from '@lobechat/const';
import {
  getComposioAppByIdentifier,
  getLobehubConnectorProviderById,
  INTEREST_AREA_KEYS,
  TASK_TEMPLATE_CATEGORIES,
  TASK_TEMPLATE_ICONS,
} from '@lobechat/const';
import { AdminConsoleSettingsModel, type LobeChatDatabase } from '@lobechat/database';
import type {
  AdminConsoleTaskTemplateConfigUpdate,
  AdminConsoleTaskTemplateConfigView,
} from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import { TRPCError } from '@trpc/server';

import { resolveUpdatedByName } from './userName';

/**
 * The deployment's own home-page recommendation set
 * (`admin_console_settings.config.taskTemplates`).
 *
 * The daily brief normally asks Market for its cards. This slice lets an
 * administrator author that set locally instead; when it is empty or disabled
 * the Market path runs unchanged, so a deployment that never opens the page
 * behaves exactly as it did before.
 *
 * Stored rows are `TaskTemplate`, so they feed the same pipeline the Market
 * response does. Validation lives here once, and the cron check is exported
 * because the Market response parser uses the same rule: a template that saves
 * is a template the scheduler can fire.
 */

/** Bounds a payload the page can never legitimately reach. */
const MAX_ITEMS = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_INSTRUCTION_LENGTH = 4000;
const MAX_IDENTIFIER_LENGTH = 200;

const invalidConfig = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

const isCronNumber = (value: string, max: number) => {
  if (!/^\d+$/.test(value)) return false;
  const parsed = Number.parseInt(value, 10);
  return parsed >= 0 && parsed <= max;
};

const isCronStep = (value: string, max: number) => {
  if (!/^\*\/\d+$/.test(value)) return false;
  const parsed = Number.parseInt(value.slice(2), 10);
  return parsed >= 1 && parsed <= max;
};

const isCronNumberList = (value: string, max: number) =>
  value.split(',').every((item) => isCronNumber(item, max));

/**
 * The subset of cron the task scheduler actually accepts: a minute and an hour,
 * any day of month and month, and a weekday list. Anything richer would be
 * stored but never fire, so it is rejected instead. Single source of truth for
 * both the Market response and the admin write path.
 */
export const isSupportedTaskTemplateCronPattern = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;

  const parts = value.trim().split(/\s+/);
  if (parts.length !== 5) return false;

  const [minute, hour, dayOfMonth, month, weekday] = parts;
  if (
    !(minute === '*' || isCronNumberList(minute, 59) || isCronStep(minute, 59)) ||
    !(hour === '*' || isCronNumberList(hour, 23) || isCronStep(hour, 24))
  ) {
    return false;
  }
  if (dayOfMonth !== '*' || month !== '*') return false;

  return weekday === '*' || isCronNumberList(weekday, 6);
};

const isKnownConnector = (connector: TaskTemplateConnector) =>
  connector.source === 'lobehub'
    ? !!getLobehubConnectorProviderById(connector.identifier)
    : !!getComposioAppByIdentifier(connector.identifier);

const isCategory = (value: unknown): value is TaskTemplate['category'] =>
  typeof value === 'string' && (TASK_TEMPLATE_CATEGORIES as readonly string[]).includes(value);

const isInterest = (value: unknown): value is TaskTemplate['interests'][number] =>
  typeof value === 'string' && (INTEREST_AREA_KEYS as readonly string[]).includes(value);

const isIcon = (value: unknown): value is TaskTemplate['icon'] =>
  typeof value === 'string' && (TASK_TEMPLATE_ICONS as readonly string[]).includes(value);

const requiredText = (value: unknown, max: number): string => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > max) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
  }
  return trimmed;
};

const normalizeConnectors = (value: unknown): TaskTemplateConnector[] => {
  if (!Array.isArray(value)) throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);

  return value.map((raw) => {
    const connector = raw as Partial<TaskTemplateConnector>;
    if (
      typeof connector?.identifier !== 'string' ||
      typeof connector.required !== 'boolean' ||
      (connector.source !== 'composio' && connector.source !== 'lobehub')
    ) {
      throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
    }

    const normalized = {
      identifier: connector.identifier.trim(),
      required: connector.required,
      source: connector.source,
    } satisfies TaskTemplateConnector;

    if (!isKnownConnector(normalized)) {
      throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplateConnector);
    }
    return normalized;
  });
};

/**
 * Validate one row and give it an id.
 *
 * A new row arrives without an id; the server assigns the next free one so the
 * page never has to invent a key. An existing row keeps its id, because a user
 * browser remembers dismissed cards by id — renumbering would bring a
 * dismissed card back.
 *
 * `fallbackId` is only used when the row carries no usable id, which the read
 * path forbids (a stored row always has one).
 */
const normalizeItem = (raw: unknown, fallbackId: number): TaskTemplate => {
  const item = raw as Partial<TaskTemplate>;

  const supplied = item?.id;
  const id = supplied === undefined || supplied === 0 || supplied === null ? fallbackId : supplied;
  if (!Number.isInteger(id) || id <= 0) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
  }

  if (!isCategory(item.category)) throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);

  const interests = item.interests;
  if (!Array.isArray(interests) || interests.some((interest) => !isInterest(interest))) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
  }

  if (item.icon !== undefined && !isIcon(item.icon)) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
  }

  if (!isSupportedTaskTemplateCronPattern(item.cronPattern)) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplateCron);
  }

  return {
    category: item.category,
    connectors: normalizeConnectors(item.connectors),
    cronPattern: item.cronPattern,
    description: requiredText(item.description, MAX_DESCRIPTION_LENGTH),
    ...(item.icon ? { icon: item.icon } : {}),
    id,
    identifier: requiredText(item.identifier, MAX_IDENTIFIER_LENGTH),
    instruction: requiredText(item.instruction, MAX_INSTRUCTION_LENGTH),
    interests,
    title: requiredText(item.title, MAX_TITLE_LENGTH),
  };
};

/**
 * Validate a set the administrator is saving: unique ids and identifiers, and
 * a server-assigned id for every new row. The saved order is the display order.
 */
export const validateTaskTemplates = (items: unknown): TaskTemplate[] => {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) {
    throw invalidConfig(ADMIN_CONSOLE_ERROR.invalidTaskTemplate);
  }

  const seenIds = new Set<number>();
  const seenIdentifiers = new Set<string>();
  let nextId =
    items.reduce((max, item) => {
      const id = (item as Partial<TaskTemplate>)?.id;
      return typeof id === 'number' && id > max ? id : max;
    }, 0) + 1;

  return items.map((item) => {
    const normalized = normalizeItem(item, nextId);
    if (normalized.id === nextId) nextId += 1;

    if (seenIds.has(normalized.id)) {
      throw invalidConfig(ADMIN_CONSOLE_ERROR.duplicateTaskTemplateId);
    }
    if (seenIdentifiers.has(normalized.identifier)) {
      throw invalidConfig(ADMIN_CONSOLE_ERROR.duplicateTaskTemplateIdentifier);
    }

    seenIds.add(normalized.id);
    seenIdentifiers.add(normalized.identifier);
    return normalized;
  });
};

/**
 * Re-validate a stored set. It was validated on write, so this only rejects a
 * row another build (or a hand edit) left unusable — it never assigns an id.
 */
const parseStoredTaskTemplates = (items: unknown): TaskTemplate[] => {
  const unusable = new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: ADMIN_CONSOLE_ERROR.invalidStoredTaskTemplates,
  });

  if (!Array.isArray(items)) throw unusable;

  try {
    return items.map((raw) => {
      const id = (raw as Partial<TaskTemplate>)?.id;
      if (typeof id !== 'number') throw unusable;
      return normalizeItem(raw, id);
    });
  } catch {
    throw unusable;
  }
};

/**
 * The stored set, validated. Unset answers "nothing configured"; a set written
 * by another build throws, which the home page treats as "use Market".
 */
export const readTaskTemplates = async (
  db: LobeChatDatabase,
): Promise<{ enabled: boolean; items: TaskTemplate[] }> => {
  const row = await new AdminConsoleSettingsModel(db).getSettings();
  const stored = row?.config?.taskTemplates;

  if (!stored) return { enabled: false, items: [] };

  return { enabled: stored.enabled === true, items: parseStoredTaskTemplates(stored.items) };
};

/** Admin-page read: the stored set plus the row version, for the edit form. */
export const readTaskTemplateConfig = async (
  db: LobeChatDatabase,
): Promise<AdminConsoleTaskTemplateConfigView> => {
  const row = await new AdminConsoleSettingsModel(db).getSettings();

  if (!row?.config?.taskTemplates) {
    return { enabled: false, items: [], updatedAt: null, updatedBy: null };
  }

  return {
    enabled: row.config.taskTemplates.enabled === true,
    items: parseStoredTaskTemplates(row.config.taskTemplates.items),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: await resolveUpdatedByName(db, row.updatedBy),
  };
};

export class AdminConsoleTaskTemplateService {
  private readonly model: AdminConsoleSettingsModel;

  constructor(
    private readonly db: LobeChatDatabase,
    private readonly actingUserId: string,
  ) {
    this.model = new AdminConsoleSettingsModel(db);
  }

  updateConfig = async (
    input: AdminConsoleTaskTemplateConfigUpdate,
  ): Promise<AdminConsoleTaskTemplateConfigView> => {
    // The validated set is what gets stored, so it is also what gets returned:
    // re-parsing the row would only re-derive the same value.
    const saved = { enabled: input.enabled === true, items: validateTaskTemplates(input.items) };

    const row = await this.model.updateSettingsConfig(
      { taskTemplates: saved },
      this.actingUserId,
      input.expectedUpdatedAt === undefined ? undefined : new Date(input.expectedUpdatedAt),
    );

    // Reads are uncached (recommend re-reads the row per request), so a save is
    // live on the next page load with nothing to invalidate.
    return {
      ...saved,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: await resolveUpdatedByName(this.db, row.updatedBy),
    };
  };
}

export const createAdminConsoleTaskTemplateService = (db: LobeChatDatabase, actingUserId: string) =>
  new AdminConsoleTaskTemplateService(db, actingUserId);
