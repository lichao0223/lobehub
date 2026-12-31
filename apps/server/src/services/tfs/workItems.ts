import { z } from 'zod';

import type { TfsClient } from './client';
import { assertWiql, hasControlCharacter, tfsSegment } from './workItemGuard';
import { descriptionImages } from './workItemImages';

/** Workflow states that mean "closed" across the common TFS process templates. */
export const DEFAULT_EXCLUDED_STATES = [
  '已关闭',
  '关闭',
  '已完成',
  '已取消',
  '已移除',
  '已拒绝',
  'Closed',
  'Done',
  'Removed',
  'Cancelled',
  'Rejected',
  'Abandoned',
];

const WORK_ITEM_FIELDS = [
  'System.Id',
  'System.Title',
  'System.WorkItemType',
  'System.State',
  'System.AssignedTo',
  'System.CreatedBy',
  'System.ChangedBy',
  'System.CreatedDate',
  'System.ChangedDate',
  'System.AreaPath',
  'System.IterationPath',
  // Dates (normalised to ISO by `normalizeFields`) and effort. Scheduling.* exists on
  // 任务 / 用户情景; TFS simply omits a field the item's type does not define.
  'Microsoft.VSTS.Scheduling.TargetDate',
  'Microsoft.VSTS.Common.ClosedDate',
  'Microsoft.VSTS.Scheduling.CompletedWork',
  'Microsoft.VSTS.Scheduling.OriginalEstimate',
  'Microsoft.VSTS.Scheduling.RemainingWork',
  'Microsoft.VSTS.Scheduling.StoryPoints',
  'Microsoft.VSTS.Scheduling.Effort',
] as const;

/**
 * The two work item categories listed by the conversation input box. Collections
 * use both Chinese and English spellings for User Story, while Bug is stable.
 */
export const RESOURCE_TYPES = ['用户情景', 'User Story', 'Bug'];

/**
 * The resource picker lists work in progress only: resolved or closed work items
 * are not something to start a turn from.
 */
export const RESOURCE_OPEN_STATES = ['新建', '活动', 'New', 'Active'];

/**
 * The resource picker shows the work item type, description and acceptance
 * criteria too; the tool surface leaves them out to stay small. The type is
 * already part of `WORK_ITEM_FIELDS` (`System.WorkItemType`), so each row can be
 * grouped as User Story or Bug by the caller.
 */
export const RESOURCE_FIELDS = [
  ...WORK_ITEM_FIELDS,
  'System.Description',
  'Microsoft.VSTS.Common.AcceptanceCriteria',
];

/** The resource picker's page size: search narrows a big project, and one page stays one details batch. */
export const RESOURCE_TOP = 50;

const IDENTITY_FIELDS = new Set([
  'System.AssignedTo',
  'System.AuthorizedAs',
  'System.ChangedBy',
  'System.CreatedBy',
]);

const DEFAULT_TOP = 200;
const MAX_TOP = 1000;
/**
 * Ids per details request. This collection's IIS caps the query string at 2048
 * characters and answers past it with an HTML 404 page: 200 seven-digit ids plus
 * the field list encode to ~2.6 KB, while 100 stay around ~1.6 KB. WIQL `$top`
 * was never the limit — the details URL is.
 */
const DETAIL_BATCH = 100;
const MAX_IDS = 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const ORDER_BY = {
  changed: '[System.ChangedDate] DESC',
  created: '[System.CreatedDate] DESC',
  priority: '[Microsoft.VSTS.Common.Priority] ASC',
} as const;

export interface TfsIdentity {
  displayName: string;
  uniqueName?: string;
}

export interface TfsWorkItem {
  /** 6.0-only adaptation (S0): identity fields become `{ displayName, uniqueName }`, dates ISO strings. */
  fields: Record<string, unknown>;
  id: number;
}

export interface TfsList<T> {
  items: T[];
  /** Rows carried by this answer; TFS WIQL does not report a separate match count. */
  total: number;
  /** True when more rows matched than the page (or id list) allowed; narrow the query instead. */
  truncated: boolean;
}

export interface TfsWorkItemQuery {
  areaPath?: string;
  assignedTo?: string;
  changedSince?: string;
  closedDateFrom?: string;
  closedDateTo?: string;
  iteration?: string;
  orderBy?: keyof typeof ORDER_BY;
  project?: string;
  states?: string[];
  targetDateFrom?: string;
  targetDateTo?: string;
  top?: number;
  types?: string[];
}

/** One iteration classification node, flattened to the work item `System.IterationPath` form. */
export interface TfsIteration {
  finishDate?: string;
  hasChildren: boolean;
  name: string;
  /** `Project\Iteration`, the value `queryWorkItems.iteration` filters on. */
  path: string;
  startDate?: string;
}

export interface TfsIterations {
  /** Today falls between startDate and finishDate, both inclusive. */
  current?: TfsIteration;
  items: TfsIteration[];
  /** Largest startDate. */
  latest?: TfsIteration;
  /** Smallest startDate later than today. */
  next?: TfsIteration;
}

interface TfsIterationNode {
  attributes?: { finishDate?: string; startDate?: string };
  children?: TfsIterationNode[];
  hasChildren?: boolean;
  name: string;
  path?: string;
}

const wiqlResponse = z.object({ workItems: z.array(z.object({ id: z.number() })).optional() });
const workItemsResponse = z.object({
  value: z.array(
    z.object({ fields: z.record(z.string(), z.unknown()).optional(), id: z.number() }),
  ),
});
const typesResponse = z.object({
  value: z.array(z.object({ description: z.string().optional(), name: z.string() })),
});
const typeFieldResponse = z
  .object({
    allowedValues: z.array(z.string()).nullish(),
    alwaysRequired: z.boolean().optional(),
    defaultValue: z.unknown().optional(),
    helpText: z.string().optional(),
    name: z.string().optional(),
    referenceName: z.string().optional(),
  })
  .passthrough();
const typeMetadataResponse = z.object({
  description: z.string().optional(),
  fieldInstances: z.array(typeFieldResponse).optional(),
  fields: z.array(typeFieldResponse).optional(),
  name: z.string().optional(),
});
const typeFieldsResponse = z.object({ value: z.array(typeFieldResponse) });
const iterationNodeResponse: z.ZodType<TfsIterationNode> = z.lazy(() =>
  z.object({
    attributes: z
      .object({ finishDate: z.string().optional(), startDate: z.string().optional() })
      .optional(),
    children: z.array(iterationNodeResponse).optional(),
    hasChildren: z.boolean().optional(),
    name: z.string(),
    path: z.string().optional(),
  }),
);
/** `$depth` for the iteration tree: deep enough for real projects, which nest a couple of levels. */
const ITERATION_DEPTH = '10';

export interface TfsWorkItemTypeFieldMetadata {
  allowedValues?: string[];
  alwaysRequired: boolean;
  defaultValue?: unknown;
  helpText?: string;
  name: string;
  referenceName: string;
}

export interface TfsWorkItemTypeMetadata {
  description: string;
  fields?: TfsWorkItemTypeFieldMetadata[];
  name: string;
}

/** What only the expanded fields read knows: the picklist values and the declared default. */
export interface TfsFieldChoice {
  allowedValues?: string[];
  defaultValue?: unknown;
  referenceName: string;
}

/** TFS sends null for "no default" and `[]` for "no picklist": both mean absent here. */
const defaultValueOf = (value: unknown): unknown => {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
};

const allowedValuesOf = (values: string[] | null | undefined): string[] | undefined => {
  const choices = (values ?? []).filter((value) => value.trim() !== '');
  return choices.length > 0 ? choices : undefined;
};

const normalizeTypeFields = (
  rows: z.infer<typeof typeFieldResponse>[] | undefined,
): TfsWorkItemTypeFieldMetadata[] => {
  const seen = new Set<string>();
  const fields: TfsWorkItemTypeFieldMetadata[] = [];
  for (const row of rows ?? []) {
    const referenceName = row.referenceName?.trim();
    if (!referenceName || seen.has(referenceName)) continue;
    seen.add(referenceName);
    const allowedValues = allowedValuesOf(row.allowedValues);
    const defaultValue = defaultValueOf(row.defaultValue);
    fields.push({
      ...(allowedValues && { allowedValues }),
      alwaysRequired: row.alwaysRequired === true,
      ...(defaultValue !== undefined && { defaultValue }),
      ...(row.helpText?.trim() && { helpText: row.helpText.trim() }),
      name: row.name?.trim() || referenceName,
      referenceName,
    });
  }
  return fields;
};

/** Quote a WIQL literal: escapes quotes and refuses control characters or oversized values. */
const text = (value: string) => {
  if (value.length > 512 || hasControlCharacter(value)) throw new Error('TFS_INVALID_QUERY');
  return `'${value.replaceAll("'", "''")}'`;
};
const list = (values: string[]) => `(${values.map(text).join(', ')})`;
const limitOf = (top?: number) =>
  Math.min(Math.max(Number.isFinite(top) ? Math.trunc(top as number) : DEFAULT_TOP, 1), MAX_TOP);

/** `YYYY-MM-DD` and a real calendar day — 2026-02-30 is rejected, not rolled over. */
const dayOf = (value: string) => {
  if (!DAY.test(value)) throw new Error('TFS_INVALID_QUERY');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error('TFS_INVALID_QUERY');
  return value;
};

/** Next day in UTC: a `<= to` filter becomes the half-open `< next day` in WIQL. */
const nextDayOf = (value: string) => {
  const date = new Date(`${dayOf(value)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const normalizeIdentity = (value: unknown): TfsIdentity | null => {
  if (typeof value === 'string') return value ? { displayName: value, uniqueName: value } : null;
  if (!value || typeof value !== 'object') return null;
  const { displayName, uniqueName } = value as Record<string, unknown>;
  const name = typeof displayName === 'string' ? displayName : uniqueName;
  if (typeof name !== 'string') return null;
  return { displayName: name, ...(typeof uniqueName === 'string' && { uniqueName }) };
};

const isDate = (key: string, value: unknown): value is string =>
  key.endsWith('Date') && typeof value === 'string' && !Number.isNaN(Date.parse(value));

const normalizeFields = (fields: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      IDENTITY_FIELDS.has(key)
        ? normalizeIdentity(value)
        : isDate(key, value)
          ? new Date(value).toISOString()
          : value,
    ]),
  );

const wiqlOf = (conditions: string[], orderBy?: keyof typeof ORDER_BY) =>
  [
    'SELECT [System.Id] FROM WorkItems',
    conditions.length > 0 && `WHERE ${conditions.join(' AND ')}`,
    orderBy && `ORDER BY ${ORDER_BY[orderBy]}`,
  ]
    .filter(Boolean)
    .join(' ');

/** Builds WIQL server-side from structured options; a raw WIQL string never crosses this boundary. */
const conditionsOf = (query: TfsWorkItemQuery) => {
  const out: string[] = [];
  if (query.project) out.push(`[System.TeamProject] = ${text(tfsSegment.parse(query.project))}`);
  if (query.assignedTo)
    out.push(
      `[System.AssignedTo] = ${query.assignedTo === '@Me' ? '@Me' : text(query.assignedTo)}`,
    );
  if (query.states?.length) out.push(`[System.State] IN ${list(query.states)}`);
  if (query.types?.length) out.push(`[System.WorkItemType] IN ${list(query.types)}`);
  if (query.iteration) out.push(`[System.IterationPath] UNDER ${text(query.iteration)}`);
  if (query.areaPath) out.push(`[System.AreaPath] UNDER ${text(query.areaPath)}`);
  if (query.changedSince) {
    out.push(`[System.ChangedDate] >= ${text(dayOf(query.changedSince))}`);
  }
  for (const [field, from, to] of [
    ['Microsoft.VSTS.Scheduling.TargetDate', query.targetDateFrom, query.targetDateTo],
    ['Microsoft.VSTS.Common.ClosedDate', query.closedDateFrom, query.closedDateTo],
  ] as const) {
    if (from) out.push(`[${field}] >= ${text(dayOf(from))}`);
    if (to) out.push(`[${field}] < ${text(nextDayOf(to))}`);
  }
  return out;
};

/**
 * Read-only work item queries over the existing `requestTfs` channel (via TfsClient.read).
 * Never logs or returns credentials, URLs or raw transport errors.
 */
export class TfsWorkItemsService {
  constructor(private client: TfsClient) {}

  async myOpenItems(opts: {
    changedSince?: string;
    excludeStates?: string[];
    iteration?: string;
    project?: string;
    top?: number;
    types?: string[];
  }): Promise<TfsList<TfsWorkItem>> {
    return this.run(
      wiqlOf(
        [
          opts.project && `[System.TeamProject] = ${text(tfsSegment.parse(opts.project))}`,
          '[System.AssignedTo] = @Me',
          `[System.State] NOT IN ${list(opts.excludeStates?.length ? opts.excludeStates : DEFAULT_EXCLUDED_STATES)}`,
          ...conditionsOf({
            changedSince: opts.changedSince,
            iteration: opts.iteration,
            types: opts.types,
          }),
        ].filter((condition): condition is string => Boolean(condition)),
        'changed',
      ),
      opts.top,
    );
  }

  async query(opts: TfsWorkItemQuery = {}): Promise<TfsList<TfsWorkItem>> {
    return this.run(wiqlOf(conditionsOf(opts), opts.orderBy), opts.top);
  }

  /**
   * Resources of one project assigned to the bound account and still open, most
   * recently changed first — the composer's resource picker. A title/ID `search`
   * narrows it server-side, so a large project never ships its whole backlog to
   * the browser.
   */
  async resources(opts: {
    project: string;
    search?: string;
    top?: number;
  }): Promise<TfsList<TfsWorkItem>> {
    const conditions = conditionsOf({
      assignedTo: '@Me',
      project: opts.project,
      states: RESOURCE_OPEN_STATES,
      types: RESOURCE_TYPES,
    });
    const search = opts.search?.trim();
    if (search) {
      // WIQL `CONTAINS` is already a substring match; `%` here would be literal.
      conditions.push(
        `([System.Title] CONTAINS ${text(search)} OR [System.Id] = ${Number(search) || 0})`,
      );
    }
    return this.run(wiqlOf(conditions, 'changed'), opts.top ?? RESOURCE_TOP, RESOURCE_FIELDS);
  }

  /**
   * Attachment names of one work item. Relations are expanded on the details read
   * so the picker can list them without a second round trip per story.
   */
  /**
   * The files and in-body images of one work item. TFS keeps the two apart: a
   * file is an `AttachedFile` relation, while a pasted screenshot only exists as
   * an `<img src>` inside the description — same request, so both come back here.
   */
  async attachments(
    id: number,
  ): Promise<TfsList<{ name: string; url: string }> & { images: string[] }> {
    const { data } = await this.client.read(
      '/_apis/wit/workitems',
      z.object({
        value: z.array(
          z.object({
            fields: z.record(z.string(), z.unknown()).optional(),
            relations: z
              .array(
                z.object({
                  attributes: z.object({ name: z.string().optional() }).optional(),
                  rel: z.string().optional(),
                  url: z.string(),
                }),
              )
              .optional(),
          }),
        ),
      }),
      // No `fields` here: this collection answers a non-2xx to `$expand=relations`
      // combined with a field list, and the default response carries every field.
      { ids: String(id), $expand: 'relations' },
    );
    const workItem = data.value[0];
    const items = (workItem?.relations ?? [])
      .filter((relation) => relation.rel === 'AttachedFile')
      .map((relation) => ({
        name: relation.attributes?.name ?? relation.url.split('/').at(-1) ?? 'attachment',
        url: relation.url,
      }));
    const field = (name: string) => {
      const value = workItem?.fields?.[name];
      return typeof value === 'string' ? value : undefined;
    };
    return {
      images: descriptionImages(
        field('System.Description'),
        field('Microsoft.VSTS.Common.AcceptanceCriteria'),
      ),
      items,
      total: items.length,
      truncated: false,
    };
  }

  /**
   * Reads details in batches. The `workitems` GET takes up to 200 ids, but the
   * encoded ids + field list outgrow the server's URL limit first, so batches stay
   * at `DETAIL_BATCH`.
   */
  async get(ids: number[], fields?: string[]): Promise<TfsList<TfsWorkItem>> {
    const valid = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
    const unique = valid.slice(0, MAX_IDS);
    const fieldList = fields?.length ? fields.join(',') : WORK_ITEM_FIELDS.join(',');
    const items: TfsWorkItem[] = [];
    for (let index = 0; index < unique.length; index += DETAIL_BATCH) {
      const idsParam = unique.slice(index, index + DETAIL_BATCH).join(',');
      const { data } = await this.client.read('/_apis/wit/workitems', workItemsResponse, {
        fields: fieldList,
        ids: idsParam,
      });
      items.push(
        ...data.value
          .filter((row) => row.fields)
          .map((row) => ({ fields: normalizeFields(row.fields!), id: row.id })),
      );
    }
    return { items, total: items.length, truncated: valid.length > unique.length };
  }

  async types(project: string, type?: string): Promise<TfsList<TfsWorkItemTypeMetadata>> {
    const projectSegment = encodeURIComponent(tfsSegment.parse(project));
    if (!type || !type.trim()) {
      const { data } = await this.client.read(
        `/${projectSegment}/_apis/wit/workitemtypes`,
        typesResponse,
      );
      const items = data.value.map((row) => ({
        description: row.description ?? '',
        name: row.name,
      }));
      return { items, total: items.length, truncated: false };
    }

    const typeName = tfsSegment.parse(type);
    const { data } = await this.client.read(
      `/${projectSegment}/_apis/wit/workitemtypes/${encodeURIComponent(typeName)}`,
      typeMetadataResponse,
    );
    const fields = normalizeTypeFields(data.fields);
    const resolvedFields = fields.length > 0 ? fields : normalizeTypeFields(data.fieldInstances);
    if (resolvedFields.length === 0) {
      throw new Error('TFS_METADATA_UNAVAILABLE');
    }
    const item: TfsWorkItemTypeMetadata = {
      description: data.description ?? '',
      fields: resolvedFields,
      name: data.name?.trim() || typeName,
    };
    return { items: [item], total: 1, truncated: false };
  }

  /**
   * Picklist values and defaults for the requested fields of one type. Only the
   * `/fields?$expand=allowedValues` read carries them (the type read never does)
   * and it takes seconds, so the create path asks for it once when fields are
   * missing — never inside `types`.
   */
  async fieldChoices(
    project: string,
    type: string,
    referenceNames: string[],
  ): Promise<TfsFieldChoice[]> {
    const wanted = new Set(referenceNames);
    if (wanted.size === 0) return [];
    const projectSegment = encodeURIComponent(tfsSegment.parse(project));
    const typeName = tfsSegment.parse(type);
    const { data } = await this.client.read(
      `/${projectSegment}/_apis/wit/workitemtypes/${encodeURIComponent(typeName)}/fields`,
      typeFieldsResponse,
      { $expand: 'allowedValues' },
    );
    return normalizeTypeFields(data.value)
      .filter((field) => wanted.has(field.referenceName))
      .map(({ allowedValues, defaultValue, referenceName }) => ({
        ...(allowedValues && { allowedValues }),
        ...(defaultValue !== undefined && { defaultValue }),
        referenceName,
      }));
  }

  /**
   * The project's iteration tree in one read, flattened to the `Project\Iteration`
   * form work items carry, plus the three dates people ask about: the iteration
   * containing today, the next one to start and the newest by start date. The
   * dates travel as TFS returns them (ISO strings); `now` is injectable for tests.
   */
  async iterations(project: string, now: Date = new Date()): Promise<TfsIterations> {
    const projectSegment = encodeURIComponent(tfsSegment.parse(project));
    const { data } = await this.client.read(
      `/${projectSegment}/_apis/wit/classificationnodes/Iterations`,
      iterationNodeResponse,
      { $depth: ITERATION_DEPTH },
    );
    const items: TfsIteration[] = [];
    // The response root is the project's Iterations folder, not an iteration: its
    // raw path (`\RSMP\迭代`) also has a level work items do not. Children hang off
    // the project name instead — `RSMP\迭代25-2026` is what `System.IterationPath`
    // holds and what `queryWorkItems.iteration` filters on.
    const walk = (node: TfsIterationNode, parent: string) => {
      const path = `${parent}\\${node.name}`;
      items.push({
        ...(node.attributes?.finishDate && { finishDate: node.attributes.finishDate }),
        hasChildren: node.hasChildren === true,
        name: node.name,
        path,
        ...(node.attributes?.startDate && { startDate: node.attributes.startDate }),
      });
      for (const child of node.children ?? []) walk(child, path);
    };
    for (const child of data.children ?? []) walk(child, data.name);

    const today = now.getTime();
    const time = (value?: string) => (value ? Date.parse(value) : NaN);
    const dated = items.filter((item) => !Number.isNaN(time(item.startDate)));
    const current = items.find(
      (item) => time(item.startDate) <= today && today <= time(item.finishDate ?? item.startDate),
    );
    const upcoming = dated
      .filter((item) => time(item.startDate) > today)
      .sort((a, b) => time(a.startDate) - time(b.startDate));
    const latest = dated.sort((a, b) => time(b.startDate) - time(a.startDate))[0];
    return {
      ...(current && { current }),
      items,
      ...(latest && { latest }),
      ...(upcoming[0] && { next: upcoming[0] }),
    };
  }

  private async run(
    wiql: string,
    top?: number,
    fields?: readonly string[],
  ): Promise<TfsList<TfsWorkItem>> {
    assertWiql(wiql);
    const limit = limitOf(top);
    // One row past the page size tells us whether the result was cut, without a second query.
    const data = await this.client.wiql(wiqlResponse, wiql, { $top: String(limit + 1) });
    const ids = (data.workItems ?? []).map((row) => row.id);
    const { items } = await this.get(ids.slice(0, limit), fields ? [...fields] : undefined);
    return { items, total: items.length, truncated: ids.length > limit };
  }
}
