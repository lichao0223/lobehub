import type { TfsToolService, TfsWorkItemView } from '@lobechat/builtin-tool-tfs';
import type { LobeChatDatabase } from '@lobechat/database';

import type { TfsClient } from './client';
import { TfsConnectionService } from './connection';
import { TfsWorkItemCreateService } from './workItemCreate';
import type { TfsWorkItem } from './workItems';
import { TfsWorkItemsService } from './workItems';

/** Identity fields arrive as `{ displayName, uniqueName }` after S1 normalisation. */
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

/** TFS sends a number or a numeric string; anything else is absent. */
const number = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const DATE_FIELDS = [
  ['targetDate', 'Microsoft.VSTS.Scheduling.TargetDate'],
  ['closedDate', 'Microsoft.VSTS.Common.ClosedDate'],
] as const;

const NUMBER_FIELDS = [
  ['completedWork', 'Microsoft.VSTS.Scheduling.CompletedWork'],
  ['originalEstimate', 'Microsoft.VSTS.Scheduling.OriginalEstimate'],
  ['remainingWork', 'Microsoft.VSTS.Scheduling.RemainingWork'],
  ['storyPoints', 'Microsoft.VSTS.Scheduling.StoryPoints'],
  ['effort', 'Microsoft.VSTS.Scheduling.Effort'],
] as const;

export const toView = (item: TfsWorkItem): TfsWorkItemView => {
  const view: TfsWorkItemView = {
    assignedTo: displayName(item.fields['System.AssignedTo']),
    changedDate: text(item.fields['System.ChangedDate']),
    id: item.id,
    state: text(item.fields['System.State']),
    title: text(item.fields['System.Title']),
    workItemType: text(item.fields['System.WorkItemType']),
  };
  // Omitted when the item's type has no such field: no `undefined` keys in the view.
  for (const [key, reference] of DATE_FIELDS) {
    const value = text(item.fields[reference]);
    if (value) view[key] = value;
  }
  for (const [key, reference] of NUMBER_FIELDS) {
    const value = number(item.fields[reference]);
    if (value !== undefined) view[key] = value;
  }
  return view;
};

const toList = (list: { items: TfsWorkItem[]; truncated: boolean }) => ({
  items: list.items.map(toView),
  total: list.items.length,
  truncated: list.truncated,
});

/**
 * The service facade `TfsExecutionRuntime` is constructed with. One lazily
 * built client (one decrypt) per tool call; lazily so a missing binding reaches
 * the model as `TFS_NOT_CONNECTED` instead of failing the runtime factory.
 */
export const createTfsToolService = (
  db: LobeChatDatabase,
  { userId }: { userId: string },
): TfsToolService => {
  let client: Promise<TfsClient> | undefined;
  const getClient = () => (client ??= new TfsConnectionService(db, userId).client());
  const service = getClient().then((instance) => {
    const workItems = new TfsWorkItemsService(instance);
    return { create: new TfsWorkItemCreateService(instance, workItems), workItems };
  });

  return {
    createPullRequest: async (params) => (await getClient()).createPullRequest(params),
    createWorkItem: async (params) => (await service).create.create(params),
    getWorkItem: async ({ ids }) => toList(await (await service).workItems.get(ids)),
    listIterations: async ({ project }) => await (await service).workItems.iterations(project),
    listMyOpenItems: async (params) => toList(await (await service).workItems.myOpenItems(params)),
    // ponytail: first page only (100 projects); page with `next` if a collection ever exceeds it.
    listProjects: async () =>
      (await (await getClient()).projects()).items.map(({ id, name }) => ({ id, name })),
    listWorkItemTypes: async ({ project, type }) => {
      const { workItems } = await service;
      const list = await workItems.types(project, type);
      // `types` stays one fast request; only an explicit type read pays the bulk
      // picklist read (`fields?$expand=allowedValues`) so the model sees real choices.
      const required = list.items[0]?.fields?.filter((field) => field.alwaysRequired) ?? [];
      const choices =
        type && required.length > 0
          ? await workItems
              .fieldChoices(
                project,
                type,
                required.map((field) => field.referenceName),
              )
              .catch(() => [])
          : [];
      const choiceOf = new Map(choices.map((choice) => [choice.referenceName, choice]));
      return list.items.map(({ description, fields, name }) => ({
        description,
        ...(fields && {
          fields: fields.map((field) => {
            const choice = choiceOf.get(field.referenceName);
            const allowedValues = field.allowedValues ?? choice?.allowedValues;
            const defaultValue = field.defaultValue ?? choice?.defaultValue;
            return {
              ...field,
              ...(allowedValues && { allowedValues }),
              ...(defaultValue !== undefined && { defaultValue }),
            };
          }),
        }),
        name,
      }));
    },
    queryWorkItems: async (params) => toList(await (await service).workItems.query(params)),
  };
};
