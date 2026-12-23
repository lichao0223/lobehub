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

const toView = (item: TfsWorkItem): TfsWorkItemView => ({
  assignedTo: displayName(item.fields['System.AssignedTo']),
  changedDate: text(item.fields['System.ChangedDate']),
  id: item.id,
  state: text(item.fields['System.State']),
  title: text(item.fields['System.Title']),
  workItemType: text(item.fields['System.WorkItemType']),
});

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
    listWorkItemTypes: async ({ project, type }) =>
      (await (await service).workItems.types(project, type)).items.map(
        ({ description, fields, name }) => ({
          description,
          ...(fields ? { fields } : {}),
          name,
        }),
      ),
    queryWorkItems: async (params) => toList(await (await service).workItems.query(params)),
  };
};
