import { z } from 'zod';

import type { TfsClient } from './client';
import { hasControlCharacter, tfsSegment } from './workItemGuard';
import type { TfsWorkItemsService } from './workItems';

/** What a caller may ask for. Only project, type and title are unconditional. */
export interface TfsCreateWorkItemInput {
  acceptanceCriteria?: string;
  activity?: string;
  areaPath?: string;
  assignedTo?: string;
  description?: string;
  iterationPath?: string;
  /** Custom.e90d429f… 是否涉及重点模块. */
  keyModule?: string;
  originalEstimate?: number;
  parentId?: number;
  /** Custom.33013e1b… 优先级别 — a picklist, not the numeric `Priority` field. */
  priorityLevel?: string;
  project: string;
  /** Custom.90c20a2f… 版本. */
  releaseVersion?: string;
  remainingWork?: number;
  targetDate?: string;
  title: string;
  type: string;
  valueArea?: string;
}

/** One field the creation cannot proceed without, with where a real value may come from. */
export interface TfsRequiredField {
  field: string;
  hint: string;
  label: string;
}

export interface TfsCreatedWorkItem {
  id: number;
  /** Fields filled from the parent item instead of the caller. */
  inherited: string[];
  /** Exactly what went into the patch, in order — report this verbatim. */
  submitted: { field: string; value: unknown }[];
  url: string;
}

export type TfsCreateOutcome = { created: TfsCreatedWorkItem } | { missing: TfsRequiredField[] };

/** The parent fields worth inheriting; also the field list requested from TFS. */
const INHERITED_FIELDS = [
  'Microsoft.VSTS.Scheduling.TargetDate',
  'System.AreaPath',
  'System.AssignedTo',
  'System.IterationPath',
] as const;

/**
 * Fields the RSMP 「任务」 workflow rejects with TF401320 when absent, verified
 * against the live collection (see `references/rsmp.md`). Other projects and
 * types get no local rule: the project's process template decides, and inventing
 * a value here is exactly what this service refuses to do.
 */
const RSMP_TASK_REQUIRED: TfsRequiredField[] = [
  {
    field: 'System.AreaPath',
    hint: '父项的 System.AreaPath（传 parentId 自动继承），或用户指定的区域路径',
    label: '区域路径',
  },
  {
    field: 'System.IterationPath',
    hint: '父项的 System.IterationPath（传 parentId 自动继承），或用户指定的迭代路径',
    label: '迭代路径',
  },
  {
    field: 'System.AssignedTo',
    hint: '父项的 System.AssignedTo（传 parentId 自动继承，@Me 指绑定的 TFS 账号），或用户指定的 TFS 账号',
    label: '指派给',
  },
  {
    field: 'System.Description',
    hint: '用户确认的需求 / 完成说明；不要用标题复述充数',
    label: '说明',
  },
  {
    field: 'Microsoft.VSTS.Common.Activity',
    hint: '父项同类任务的惯例取值（完成代码开发时通常为「开发」），须经用户确认',
    label: '活动',
  },
  {
    field: 'Microsoft.VSTS.Scheduling.OriginalEstimate',
    hint: '用户指定；可参考同人同迭代同类任务的常见工天，不要自行编造',
    label: '初始估计',
  },
  {
    field: 'Microsoft.VSTS.Scheduling.RemainingWork',
    hint: '用户指定；新建任务通常等于初始估计，但须由用户确认而不是自动填入',
    label: '剩余工作',
  },
  {
    field: 'Microsoft.VSTS.Scheduling.TargetDate',
    hint: '父项的 Microsoft.VSTS.Scheduling.TargetDate（传 parentId 自动继承），或用户指定的 ISO 时间',
    label: '目标日期',
  },
];

/**
 * Fields the RSMP 「用户情景」 workflow rejects with TF401320 when absent. Measured
 * on the live collection 2026-12-09: a title-only create named exactly these seven
 * in `RuleValidationErrors`, and the type's own field metadata marks the same seven
 * `alwaysRequired`. `System.AreaPath` / `System.IterationPath` / `System.AssignedTo`
 * are deliberately absent — TFS defaulted the paths to `RSMP` and left the item
 * unassigned, so requiring them here would invent a gap the server does not have.
 * See `references/rsmp.md`.
 */
const RSMP_USER_STORY_REQUIRED: TfsRequiredField[] = [
  {
    field: 'System.Description',
    hint: '用户确认的需求正文；不要用标题复述充数',
    label: '说明',
  },
  {
    field: 'Microsoft.VSTS.Common.AcceptanceCriteria',
    hint: '用户确认的验收条件；可沿用父项的验收口径，但须经用户确认',
    label: '验收条件',
  },
  {
    field: 'Microsoft.VSTS.Common.ValueArea',
    hint: '只能填 TFS 允许的取值（同项目用户情景常见「业务」），由用户确认',
    label: '价值分类',
  },
  {
    field: 'Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f',
    hint: '只能填 TFS 允许的取值（已有用户情景用「1-高」）；可参考父项同类情景后由用户确认',
    label: '优先级别',
  },
  {
    field: 'Custom.90c20a2f-15c5-4a8b-bc5f-b2fb565171c5',
    hint: '用户指定的版本号（字符串；同项目用户情景示例为「0」）',
    label: '版本',
  },
  {
    field: 'Custom.e90d429f-b36d-4fec-b12d-de71fb012c67',
    hint: '只能填 TFS 允许的取值（实测已有用户情景用「否」），由用户确认',
    label: '是否涉及重点模块',
  },
  {
    field: 'Microsoft.VSTS.Scheduling.TargetDate',
    hint: '父项的 Microsoft.VSTS.Scheduling.TargetDate（传 parentId 自动继承），或用户指定的 ISO 时间',
    label: '目标日期',
  },
];

const requiredFields = (project: string, type: string) => {
  if (project.toUpperCase() !== 'RSMP') return [];
  if (type === '任务') return RSMP_TASK_REQUIRED;
  return type === '用户情景' ? RSMP_USER_STORY_REQUIRED : [];
};

const bad = (message: string) => new Error(`TFS_INVALID_INPUT: ${message}`);

const str = (field: string, value: unknown, max: number) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw bad(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max || hasControlCharacter(trimmed.replaceAll('\n', '')))
    throw bad(`${field} is too long or carries control characters`);
  return trimmed;
};

const num = (field: string, value: unknown) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000)
    throw bad(`${field} must be a number between 0 and 100000`);
  return value;
};

const when = (value: unknown) => {
  const date = str('targetDate', value, 64);
  if (date === undefined) return undefined;
  if (Number.isNaN(Date.parse(date))) throw bad('targetDate is not a date');
  return new Date(date).toISOString();
};

/** Identity fields are normalised to `{ displayName, uniqueName }`; TFS wants `Name <DOMAIN\name>`. */
const asIdentity = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() || undefined;
  if (!value || typeof value !== 'object') return undefined;
  const { displayName, uniqueName } = value as Record<string, unknown>;
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  const unique = typeof uniqueName === 'string' ? uniqueName.trim() : '';
  if (name && unique && name !== unique) return `${name} <${unique}>`;
  return name || unique || undefined;
};

const patchResult = z.object({ id: z.number(), rev: z.number().optional() });

/**
 * Creates one work item over JSON Patch. The order is the contract: inherit from
 * the parent first, report every field still missing (all of them, never a
 * guessed default), and only then POST.
 */
export class TfsWorkItemCreateService {
  constructor(
    private client: TfsClient,
    private workItems: TfsWorkItemsService,
  ) {}

  /** Browser link a person can open; the collection URL carries no credentials. */
  url(project: string, id: number) {
    return `${this.client.collection}/${encodeURIComponent(project)}/_workitems/edit/${id}`;
  }

  async create(input: TfsCreateWorkItemInput): Promise<TfsCreateOutcome> {
    const project = tfsSegment.parse(input?.project ?? '');
    const type = tfsSegment.parse(input?.type ?? '');
    const title = str('title', input?.title, 255);
    if (!title) throw bad('title is required');
    const parentId = input.parentId;
    if (parentId !== undefined && !(Number.isInteger(parentId) && parentId > 0))
      throw bad('parentId must be a positive work item id');

    const values: Record<string, unknown> = {
      'Microsoft.VSTS.Common.AcceptanceCriteria': str(
        'acceptanceCriteria',
        input.acceptanceCriteria,
        8000,
      ),
      'Microsoft.VSTS.Common.Activity': str('activity', input.activity, 64),
      'Microsoft.VSTS.Common.ValueArea': str('valueArea', input.valueArea, 64),
      'Microsoft.VSTS.Scheduling.OriginalEstimate': num('originalEstimate', input.originalEstimate),
      'Microsoft.VSTS.Scheduling.RemainingWork': num('remainingWork', input.remainingWork),
      'Microsoft.VSTS.Scheduling.TargetDate': when(input.targetDate),
      'System.AreaPath': str('areaPath', input.areaPath, 255),
      'System.AssignedTo': str('assignedTo', input.assignedTo, 255),
      'System.Description': str('description', input.description, 8000),
      'System.IterationPath': str('iterationPath', input.iterationPath, 255),
      'System.Title': title,
      // RSMP custom fields the 用户情景 workflow requires; the GUIDs are its only names.
      'Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f': str('priorityLevel', input.priorityLevel, 64),
      'Custom.90c20a2f-15c5-4a8b-bc5f-b2fb565171c5': str(
        'releaseVersion',
        input.releaseVersion,
        255,
      ),
      'Custom.e90d429f-b36d-4fec-b12d-de71fb012c67': str('keyModule', input.keyModule, 64),
    };

    const inherited = parentId ? await this.inherit(parentId, values) : [];

    const missing = requiredFields(project, type).filter(
      (rule) => values[rule.field] === undefined,
    );
    if (missing.length > 0) return { missing };

    const fields = Object.entries(values).filter(
      (entry): entry is [string, unknown] => entry[1] !== undefined,
    );
    const parentLink = parentId && {
      rel: 'System.LinkTypes.Hierarchy-Reverse',
      url: `${this.client.collection}/_apis/wit/workItems/${parentId}`,
    };
    const { id } = await this.client.write(
      `/${encodeURIComponent(project)}/_apis/wit/workitems/$${encodeURIComponent(type)}`,
      patchResult,
      [
        ...fields.map(([field, value]) => ({
          op: 'add' as const,
          path: `/fields/${field}`,
          value,
        })),
        ...(parentLink ? [{ op: 'add' as const, path: '/relations/-', value: parentLink }] : []),
      ],
      'application/json-patch+json',
    );
    return {
      created: {
        id,
        inherited,
        submitted: [
          ...fields.map(([field, value]) => ({ field, value })),
          ...(parentLink ? [{ field: '/relations/-', value: parentLink }] : []),
        ],
        url: this.url(project, id),
      },
    };
  }

  /** Fill an unset field from the parent; a caller-supplied value always wins. */
  private async inherit(parentId: number, values: Record<string, unknown>) {
    const { items } = await this.workItems.get([parentId], [...INHERITED_FIELDS]);
    const parent = items[0];
    if (!parent) throw new Error('TFS_NOT_FOUND: parent work item does not exist');
    const inherited: string[] = [];
    for (const field of INHERITED_FIELDS) {
      const value =
        field === 'System.AssignedTo'
          ? asIdentity(parent.fields[field])
          : typeof parent.fields[field] === 'string'
            ? parent.fields[field]
            : undefined;
      if (values[field] !== undefined || !value) continue;
      values[field] = value;
      inherited.push(field);
    }
    return inherited;
  }
}
