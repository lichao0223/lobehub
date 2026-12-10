export const TfsIdentifier = 'lobe-tfs';

export const TfsApiName = {
  listProjects: 'listProjects',
  listWorkItemTypes: 'listWorkItemTypes',
  listMyOpenItems: 'listMyOpenItems',
  queryWorkItems: 'queryWorkItems',
  getWorkItem: 'getWorkItem',
  createWorkItem: 'createWorkItem',
  createPullRequest: 'createPullRequest',
} as const;

export type TfsApiNameType = (typeof TfsApiName)[keyof typeof TfsApiName];

/** Stable error codes the model and the UI branch on; never a raw transport error. */
export type TfsToolErrorCode =
  | 'TFS_NOT_CONNECTED'
  | 'TFS_NOT_CONFIGURED'
  | 'WIQL_REJECTED'
  | 'TFS_REQUEST_FAILED'
  | 'INVALID_ARGUMENTS';

export interface TfsProjectView {
  id: string;
  name: string;
}

export interface TfsWorkItemTypeView {
  description: string;
  name: string;
}

/** One work item as the tool reports it: identity and dates already normalised. */
export interface TfsWorkItemView {
  assignedTo?: string;
  changedDate?: string;
  id: number;
  state?: string;
  title?: string;
  workItemType?: string;
}

export interface TfsWorkItemList {
  items: TfsWorkItemView[];
  total: number;
  /** More rows matched than the page allowed; narrow the query. */
  truncated: boolean;
}

export interface ListWorkItemTypesParams {
  project: string;
}

export interface ListMyOpenItemsParams {
  /** Restricted to items changed on/after this day (`YYYY-MM-DD`). */
  changedSince?: string;
  /** States to leave out; defaults to the closed states of the common templates. */
  excludeStates?: string[];
  iteration?: string;
  project?: string;
  top?: number;
  types?: string[];
}

export interface QueryWorkItemsParams {
  areaPath?: string;
  assignedTo?: string;
  changedSince?: string;
  iteration?: string;
  orderBy?: 'changed' | 'created' | 'priority';
  project?: string;
  states?: string[];
  top?: number;
  types?: string[];
}

export interface GetWorkItemParams {
  ids: number[];
}

/** One field a creation cannot proceed without, with where a real value may come from. */
export interface TfsRequiredFieldView {
  field: string;
  hint: string;
  label: string;
}

export interface CreateWorkItemParams {
  acceptanceCriteria?: string;
  activity?: string;
  areaPath?: string;
  assignedTo?: string;
  description?: string;
  iterationPath?: string;
  /** Custom.e90d429f… 是否涉及重点模块. */
  keyModule?: string;
  originalEstimate?: number;
  /** Parent work item id; its area/iteration/assignee/target date fill unset fields. */
  parentId?: number;
  /** Custom.33013e1b… 优先级别 — a picklist, not the numeric `Priority` field. */
  priorityLevel?: string;
  project: string;
  /** Custom.90c20a2f… 版本. */
  releaseVersion?: string;
  remainingWork?: number;
  /** ISO date/time; ignored when the field is left to the parent. */
  targetDate?: string;
  title: string;
  type: string;
  valueArea?: string;
}

export interface CreatedWorkItemView {
  id: number;
  /** Fields the service filled from the parent item instead of the caller. */
  inherited: string[];
  /** What was actually sent, in patch order. */
  submitted: { field: string; value: unknown }[];
  url: string;
}

/**
 * Creation either produced an item or reported the fields TFS requires first.
 * It never silently fills a gap, so the two cases are distinct in `state`.
 */
export type CreateWorkItemResult =
  | { created: CreatedWorkItemView; missing?: undefined }
  | { created?: undefined; missing: TfsRequiredFieldView[] };

/** Branch names are short (`fix/x`); the server adds `refs/heads/`. */
export interface CreatePullRequestParams {
  description?: string;
  project: string;
  repository: string;
  sourceBranch: string;
  /** Required: a missing target is an error, never a fallback to master/main. */
  targetBranch: string;
  title: string;
}

export interface PullRequestView {
  /** More active PRs already linked this source to this target; the newest is returned. */
  duplicates?: number;
  /** An active PR already linked these branches, so nothing was created. */
  existing: boolean;
  pullRequestId: number;
  sourceRefName: string;
  status: string;
  targetRefName: string;
  title: string;
  url: string;
}

/** Data access the runtime needs; the server implements it over TfsConnectionService. */
export interface TfsToolService {
  createPullRequest: (params: CreatePullRequestParams) => Promise<PullRequestView>;
  createWorkItem: (params: CreateWorkItemParams) => Promise<CreateWorkItemResult>;
  getWorkItem: (params: GetWorkItemParams) => Promise<TfsWorkItemList>;
  listMyOpenItems: (params: ListMyOpenItemsParams) => Promise<TfsWorkItemList>;
  listProjects: () => Promise<TfsProjectView[]>;
  listWorkItemTypes: (params: ListWorkItemTypesParams) => Promise<TfsWorkItemTypeView[]>;
  queryWorkItems: (params: QueryWorkItemsParams) => Promise<TfsWorkItemList>;
}

/** Result domain only: what the tool read, nothing about the connection. */
export interface TfsToolState {
  createdWorkItem?: CreatedWorkItemView;
  missingFields?: TfsRequiredFieldView[];
  projects?: TfsProjectView[];
  pullRequest?: PullRequestView;
  truncated?: boolean;
  workItems?: TfsWorkItemView[];
  workItemTypes?: TfsWorkItemTypeView[];
}
