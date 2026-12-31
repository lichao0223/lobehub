import type { BuiltinServerRuntimeOutput } from '@lobechat/types';

import type {
  CreatePullRequestParams,
  CreateWorkItemParams,
  GetWorkItemParams,
  ListIterationsParams,
  ListMyOpenItemsParams,
  ListWorkItemTypesParams,
  PullRequestView,
  QueryWorkItemsParams,
  TfsIterationsView,
  TfsIterationView,
  TfsProjectView,
  TfsRequiredFieldView,
  TfsToolErrorCode,
  TfsToolService,
  TfsWorkItemList,
  TfsWorkItemTypeFieldView,
  TfsWorkItemTypeView,
  TfsWorkItemView,
} from '../types';

/**
 * Collapse whatever the TFS layer threw into the four codes the model branches
 * on. Raw transport errors, the collection URL and the credentials never reach
 * the model.
 */
export const tfsErrorCode = (error: unknown): TfsToolErrorCode => {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('TFS_NOT_CONNECTED')) return 'TFS_NOT_CONNECTED';
  if (message.includes('TFS_NOT_CONFIGURED')) return 'TFS_NOT_CONFIGURED';
  if (message.includes('TFS_INVALID_INPUT')) return 'INVALID_ARGUMENTS';
  if (message.includes('WIQL_REJECTED') || message.includes('TFS_INVALID_QUERY'))
    return 'WIQL_REJECTED';
  return 'TFS_REQUEST_FAILED';
};

/** What the user (through the model) has to do about a code; the code alone is not actionable. */
const HINT: Record<TfsToolErrorCode, string> = {
  TFS_NOT_CONFIGURED:
    'The server has no TFS collection configured (TFS_COLLECTION_URL). Nothing can be read.',
  TFS_NOT_CONNECTED:
    'This account has no TFS binding for the configured collection. Ask the user to bind it in Settings → Integrations → TFS.',
  TFS_REQUEST_FAILED:
    'TFS rejected or failed the request. Read the HTTP status and detail; do not repeat the identical call. Tell the user what failed; a smaller top or narrower filters may succeed.',
  WIQL_REJECTED: 'The query conditions were rejected. Narrow or rewrite them instead of retrying.',
  INVALID_ARGUMENTS:
    'The arguments were rejected before anything was sent. Fix them, do not retry as-is.',
};

const failure = (error: unknown, code = tfsErrorCode(error)): BuiltinServerRuntimeOutput => {
  const detail = error instanceof Error ? error.message : String(error);
  // Always keep the detail: an error whose message *is* the code still carries the
  // HTTP status and TFS body the user needs (TF401320, RuleValidationErrors).
  const message = `${code}: ${HINT[code]}${detail ? ` (${detail})` : ''}`;
  return { content: message, error: { code, message, type: code }, success: false };
};

const invalid = (message: string): BuiltinServerRuntimeOutput => ({
  content: `INVALID_ARGUMENTS: ${message}`,
  error: { code: 'INVALID_ARGUMENTS', message, type: 'INVALID_ARGUMENTS' },
  success: false,
});

const oneLine = (item: TfsWorkItemView) =>
  [
    `#${item.id}`,
    item.title ?? '(no title)',
    item.workItemType ?? '(no type)',
    item.state ?? '(no state)',
    item.assignedTo,
    item.changedDate?.slice(0, 10),
    item.targetDate && `目标 ${item.targetDate.slice(0, 10)}`,
    item.closedDate && `关闭 ${item.closedDate.slice(0, 10)}`,
    item.completedWork !== undefined && `已完成 ${item.completedWork}`,
  ]
    .filter(Boolean)
    .join(' · ');

const formatWorkItems = (label: string, list: TfsWorkItemList) =>
  [
    `${label}: ${list.items.length}${list.truncated ? ' (truncated — more matched than the page; narrow the query)' : ''}`,
    ...(list.items.length === 0 ? ['No work items matched.'] : list.items.map(oneLine)),
  ].join('\n');

const stateOf = (list: TfsWorkItemList) => ({
  truncated: list.truncated,
  workItems: list.items,
});

/** Real picklist values and the declared default, when TFS gave them for this field. */
const choiceSummary = (field: { allowedValues?: string[]; defaultValue?: unknown }): string => {
  const parts: string[] = [];
  if (field.defaultValue !== undefined && field.defaultValue !== null)
    parts.push(`默认值「${String(field.defaultValue)}」，用户未指定时可直接采用`);
  if (field.allowedValues?.length) parts.push(`可选值 [${field.allowedValues.join(' | ')}]`);
  return parts.join('；');
};

const typeFieldLine = (field: TfsWorkItemTypeFieldView) => {
  const choice = field.alwaysRequired ? choiceSummary(field) || '无固定可选值/默认值' : '';
  return `- ${field.name} (${field.referenceName})${field.alwaysRequired ? ' [alwaysRequired]' : ''}${choice ? ` ${choice}` : ''}${field.helpText ? ` — ${field.helpText}` : ''}`;
};

const missingFieldLine = (field: TfsRequiredFieldView) => {
  const choice = choiceSummary(field);
  const hint = field.hint.replaceAll(/[。.；;]\s*$/g, '');
  // TFS declared a picklist or a default: offer it. Otherwise say so plainly
  // instead of leaving the model to guess a value.
  const detail = choice || `TFS 未声明可选值，${hint}`;
  return `- ${field.label}（${field.field}）: ${detail}；不要自行编造值。`;
};

/** The three lines a reader asks first: which iteration is on, next and newest. */
const named = (label: string, iteration?: TfsIterationView) =>
  `${label}: ${iteration ? `${iteration.name} (${iteration.path})` : '无'}`;

const formatIterations = (project: string, result: TfsIterationsView) => {
  const { current, items, latest, next } = result;
  const example = latest?.path ?? `${project}\\迭代`;
  return [
    named('当前迭代', current),
    named('下一个', next),
    named('最新', latest),
    `项目 ${project} 的迭代树：${items.length} 个`,
    ...items.map(
      (item) =>
        `- ${item.name} (${item.path}) — ${item.startDate ?? '无'} ~ ${item.finishDate ?? '无'}`,
    ),
    `把 path 直接传给 queryWorkItems 的 iteration 过滤（例如 ${example}）。`,
  ].join('\n');
};

/**
 * Tool-facing half of the TFS read path: validates arguments the manifest only
 * hints at, calls the injected service, and turns the result into
 * `content` / `state` / `error`. It never touches credentials.
 */
export class TfsExecutionRuntime {
  constructor(private service: TfsToolService) {}

  async listProjects(): Promise<BuiltinServerRuntimeOutput> {
    try {
      const projects: TfsProjectView[] = await this.service.listProjects();
      return {
        content:
          projects.length === 0
            ? 'The bound account can reach no TFS team project.'
            : [
                `TFS projects: ${projects.length}`,
                ...projects.map((project) => `${project.name} (${project.id})`),
              ].join('\n'),
        state: { projects },
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async listWorkItemTypes(params: ListWorkItemTypesParams): Promise<BuiltinServerRuntimeOutput> {
    const project = typeof params?.project === 'string' ? params.project.trim() : '';
    if (!project) return invalid('`project` is required — call listProjects first.');
    let type: string | undefined;
    if (params?.type !== undefined) {
      if (typeof params.type !== 'string') return invalid('`type` must be a work item type name.');
      type = params.type.trim();
      if (!type) return invalid('`type` must not be blank; omit it to list work item types.');
    }

    try {
      const types: TfsWorkItemTypeView[] = await this.service.listWorkItemTypes({
        project,
        ...(type ? { type } : {}),
      });
      if (type) {
        const fields = types.flatMap((item) => item.fields ?? []);
        if (fields.length === 0) {
          return failure(
            new Error(`TFS_METADATA_UNAVAILABLE: ${project}/${type} returned no field metadata`),
          );
        }
        return {
          content: [
            `Work item fields for ${type} in ${project}: ${fields.length}`,
            ...types.flatMap((item) => [
              `${item.name}${item.description ? ` — ${item.description}` : ''}`,
              ...(item.fields ?? []).map(typeFieldLine),
            ]),
          ].join('\n'),
          state: { workItemTypes: types },
          success: true,
        };
      }
      return {
        content:
          types.length === 0
            ? `Project ${project} defines no work item type.`
            : [
                `Work item types in ${project}: ${types.length}`,
                ...types.map(
                  (item) => `${item.name}${item.description ? ` — ${item.description}` : ''}`,
                ),
              ].join('\n'),
        state: { workItemTypes: types },
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async listIterations(params: ListIterationsParams): Promise<BuiltinServerRuntimeOutput> {
    const project = typeof params?.project === 'string' ? params.project.trim() : '';
    if (!project) return invalid('`project` is required — call listProjects first.');

    try {
      const result = await this.service.listIterations({ project });
      return {
        content: formatIterations(project, result),
        state: { iterations: result.items },
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async listMyOpenItems(params: ListMyOpenItemsParams = {}): Promise<BuiltinServerRuntimeOutput> {
    const top = params.top;
    if (top !== undefined && !(Number.isInteger(top) && top >= 1 && top <= 1000))
      return invalid('`top` must be an integer between 1 and 1000.');

    try {
      const list = await this.service.listMyOpenItems({ ...params, ...(top && { top }) });
      return {
        content: formatWorkItems('Open work items assigned to the bound account', list),
        state: stateOf(list),
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async queryWorkItems(params: QueryWorkItemsParams = {}): Promise<BuiltinServerRuntimeOutput> {
    const top = params.top;
    if (top !== undefined && !(Number.isInteger(top) && top >= 1 && top <= 1000))
      return invalid('`top` must be an integer between 1 and 1000.');

    try {
      const list = await this.service.queryWorkItems({ ...params, ...(top && { top }) });
      return {
        content: formatWorkItems('Work items matching the filters', list),
        state: stateOf(list),
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async getWorkItem(params: GetWorkItemParams): Promise<BuiltinServerRuntimeOutput> {
    const ids = Array.isArray(params?.ids)
      ? params.ids.filter((id) => Number.isInteger(id) && id > 0)
      : [];
    if (ids.length === 0)
      return invalid('`ids` must be a non-empty list of work item ids from a previous call.');
    if (ids.length > 1000) return invalid('`ids` carries at most 1000 work item ids per call.');

    try {
      const list = await this.service.getWorkItem({ ids });
      return {
        content: formatWorkItems('Work items', list),
        state: stateOf(list),
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async createPullRequest(params: CreatePullRequestParams): Promise<BuiltinServerRuntimeOutput> {
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const project = text(params?.project);
    const repository = text(params?.repository);
    const sourceBranch = text(params?.sourceBranch);
    const targetBranch = text(params?.targetBranch);
    const title = text(params?.title);
    if (!project) return invalid('`project` is required — call listProjects first.');
    if (!repository) return invalid('`repository` is required — the Git repository name.');
    if (!sourceBranch) return invalid('`sourceBranch` is required (short name, e.g. `fix/x`).');
    if (!targetBranch)
      return invalid(
        '`targetBranch` is required. Never guess master/main — ask the user which branch to merge into.',
      );
    if (!title) return invalid('`title` is required — TFS rejects a pull request without one.');

    try {
      const pullRequest: PullRequestView = await this.service.createPullRequest({
        ...params,
        project,
        repository,
        sourceBranch,
        targetBranch,
        title,
      });
      const { url, ...rest } = pullRequest;
      return {
        content: [
          pullRequest.existing
            ? `An active pull request already links ${pullRequest.sourceRefName} → ${pullRequest.targetRefName}; nothing was created.`
            : `Pull request created: #${pullRequest.pullRequestId}`,
          `URL: ${url}`,
          `Status: ${pullRequest.status}`,
          `Title: ${pullRequest.title}`,
          ...(pullRequest.duplicates && pullRequest.duplicates > 1
            ? [
                `${pullRequest.duplicates} active pull requests link these branches; #${pullRequest.pullRequestId} is the newest.`,
              ]
            : []),
        ].join('\n'),
        state: { pullRequest: { ...rest, url } },
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }

  async createWorkItem(params: CreateWorkItemParams): Promise<BuiltinServerRuntimeOutput> {
    const project = typeof params?.project === 'string' ? params.project.trim() : '';
    const type = typeof params?.type === 'string' ? params.type.trim() : '';
    const title = typeof params?.title === 'string' ? params.title.trim() : '';
    if (!project) return invalid('`project` is required — call listProjects first.');
    if (!type) return invalid('`type` is required — call listWorkItemTypes to see the names.');
    if (!title) return invalid('`title` is required.');
    if (
      params.fields !== undefined &&
      (params.fields === null || typeof params.fields !== 'object' || Array.isArray(params.fields))
    ) {
      return invalid('`fields` must be an object keyed by TFS referenceName.');
    }

    try {
      const result = await this.service.createWorkItem({
        ...(params.fields !== undefined ? { fields: params.fields } : {}),
        ...(params.parentId !== undefined ? { parentId: params.parentId } : {}),
        project,
        title,
        type,
      });
      if (result.missing) {
        const defaulted = result.defaulted ?? [];
        const message = [
          `REQUIRED_FIELDS_MISSING: ${project} 的「${type}」还需要 ${result.missing.length} 个字段，本次没有提交任何内容。`,
          ...(defaulted.length > 0
            ? [
                '已按 TFS 自己声明的默认值预填（要改就传对应字段的真实值）：',
                ...defaulted.map(
                  ({ field, label, value }) =>
                    `- ${label}（${field}）: 默认值「${String(value)}」，用户未指定时可直接采用`,
                ),
              ]
            : []),
          ...result.missing.map(missingFieldLine),
          '请向用户确认这些值；不要自行填默认值。',
        ].join('\n');
        return {
          content: message,
          error: {
            code: 'REQUIRED_FIELDS_MISSING',
            message,
            missingFields: result.missing,
            type: 'REQUIRED_FIELDS_MISSING',
          },
          state: {
            ...(defaulted.length > 0 && { defaultedFields: defaulted }),
            missingFields: result.missing,
          },
          success: false,
        };
      }

      const { created } = result;
      return {
        content: [
          `Work item created: #${created.id}`,
          `URL: ${created.url}`,
          created.inherited.length > 0 &&
            `Inherited from the parent: ${created.inherited.join(', ')}`,
          created.defaulted.length > 0 && `Defaulted from TFS: ${created.defaulted.join(', ')}`,
          'Submitted fields:',
          ...created.submitted.map(({ field, value }) => `- ${field}: ${JSON.stringify(value)}`),
        ]
          .filter(Boolean)
          .join('\n'),
        state: { createdWorkItem: created },
        success: true,
      };
    } catch (error) {
      return failure(error);
    }
  }
}
