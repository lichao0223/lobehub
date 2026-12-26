import type { InterestAreaKey, TaskTemplateCategory } from '@lobechat/const';
import type { AdminTaskTemplate, AdminTaskTemplateConnector } from '@lobechat/types';

/** One editable row. `id` is absent until the server assigns it on the first save. */
export interface TaskTemplateDraft {
  category: TaskTemplateCategory;
  connectors: AdminTaskTemplateConnector[];
  cronPattern: string;
  description: string;
  icon?: string;
  id?: number;
  identifier: string;
  instruction: string;
  interests: InterestAreaKey[];
  title: string;
}

/**
 * `AdminTaskTemplate` keeps its enums loose because `@lobechat/types` cannot
 * import `@lobechat/const`; the server validated these rows against the same
 * enums before storing them, so the page narrows them back once here.
 */
export const toDraft = (item: AdminTaskTemplate): TaskTemplateDraft => ({
  category: item.category as TaskTemplateCategory,
  connectors: item.connectors,
  cronPattern: item.cronPattern,
  description: item.description,
  icon: item.icon,
  id: item.id,
  identifier: item.identifier,
  instruction: item.instruction,
  interests: item.interests as InterestAreaKey[],
  title: item.title,
});

export const emptyDraft = (): TaskTemplateDraft => ({
  category: 'content-creation',
  connectors: [],
  cronPattern: '0 9 * * *',
  description: '',
  identifier: '',
  instruction: '',
  interests: [],
  title: '',
});

export const isDraftComplete = (draft: TaskTemplateDraft) =>
  Boolean(draft.title.trim() && draft.description.trim() && draft.instruction.trim());

const slug = (title: string) =>
  title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

/**
 * `identifier` is required and unique, but the form does not ask for it: a new
 * row derives it from its title, an existing row keeps the one it was stored
 * with (other surfaces refer to a template by it).
 */
export const identifierFor = (draft: TaskTemplateDraft, all: TaskTemplateDraft[]) => {
  if (draft.id !== undefined) return draft.identifier;

  const base = slug(draft.title.trim()) || 'template';
  const taken = new Set(all.filter((item) => item !== draft).map((item) => item.identifier));

  let identifier = base;
  for (let suffix = 2; taken.has(identifier); suffix += 1) identifier = `${base}-${suffix}`;
  return identifier;
};

/** Wire shape: the whole set is replaced, so every row is sent back. */
export const toUpdateItem = (draft: TaskTemplateDraft, all: TaskTemplateDraft[]) => {
  const { id, ...rest } = draft;

  return {
    ...rest,
    description: draft.description.trim(),
    identifier: identifierFor(draft, all),
    instruction: draft.instruction.trim(),
    title: draft.title.trim(),
    ...(id === undefined ? {} : { id }),
  };
};

const NUMBER = /^\d{1,2}$/;

export interface SimpleCron {
  hour: number;
  minute: number;
  /** Undefined for `*`; the list column only words a single weekday. */
  weekdays?: number[];
}

/**
 * Reads the plain "HH:MM, optionally on some weekdays" forms the list column
 * words. Anything else (hour steps, `*` hours) returns undefined and the row
 * shows the raw pattern — the scheduler decides what is valid, not this.
 */
export const parseSimpleCron = (pattern: string): SimpleCron | undefined => {
  const parts = pattern.trim().split(/\s+/);
  if (parts.length !== 5) return undefined;

  const [minute, hour, dayOfMonth, month, weekday] = parts;
  if (!NUMBER.test(minute) || !NUMBER.test(hour)) return undefined;
  if (dayOfMonth !== '*' || month !== '*') return undefined;

  const parsedMinute = Number(minute);
  const parsedHour = Number(hour);
  if (parsedHour > 23 || parsedMinute > 59) return undefined;

  if (weekday === '*') return { hour: parsedHour, minute: parsedMinute };

  const days = weekday.split(',');
  if (!days.every((day) => NUMBER.test(day) && Number(day) <= 6)) return undefined;

  return { hour: parsedHour, minute: parsedMinute, weekdays: days.map(Number) };
};

/** Connectors are picked as one `source:identifier` string in a multi-select. */
export const connectorValue = (connector: AdminTaskTemplateConnector) =>
  `${connector.source}:${connector.identifier}`;

export const errorCodeOf = (error: unknown): string | undefined => {
  const message = (error as Error)?.message;
  return typeof message === 'string' ? message : undefined;
};
