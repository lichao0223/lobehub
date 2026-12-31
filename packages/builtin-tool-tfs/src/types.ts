export const TfsIdentifier = 'lobe-tfs';

export const TfsApiName = {
  listProjects: 'listProjects',
  listWorkItemTypes: 'listWorkItemTypes',
  listIterations: 'listIterations',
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

export interface TfsWorkItemTypeFieldView {
  /** Real picklist values TFS accepts, when the metadata carries them. */
  allowedValues?: string[];
  alwaysRequired: boolean;
  /** A default TFS declares for the field; absent when the field has none. */
  defaultValue?: unknown;
  helpText?: string;
  name: string;
  referenceName: string;
}

export interface TfsWorkItemTypeView {
  description: string;
  /** Present when the type was requested explicitly; the type's field metadata. */
  fields?: TfsWorkItemTypeFieldView[];
  name: string;
}

/** One work item as the tool reports it: identity and dates already normalised. */
export interface TfsWorkItemView {
  assignedTo?: string;
  changedDate?: string;
  /** Closed date (ISO string); present when the type has the field and the item carries it. */
  closedDate?: string;
  /** Microsoft.VSTS.Scheduling.CompletedWork — the effort already spent. */
  completedWork?: number;
  effort?: number;
  id: number;
  originalEstimate?: number;
  remainingWork?: number;
  state?: string;
  storyPoints?: number;
  /** Target date (ISO string); present when the type has the field and the item carries it. */
  targetDate?: string;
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
  /** Optional type name; when set, also return that type's field metadata. */
  type?: string;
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

/** One iteration as the tool reports it; dates stay the ISO strings TFS returned. */
export interface TfsIterationView {
  finishDate?: string;
  hasChildren: boolean;
  name: string;
  /** `Project\Iteration`, the value to pass as `queryWorkItems.iteration`. */
  path: string;
  startDate?: string;
}

export interface TfsIterationsView {
  /** The iteration today falls in, when one does. */
  current?: TfsIterationView;
  items: TfsIterationView[];
  /** The iteration with the largest start date. */
  latest?: TfsIterationView;
  /** The iteration starting soonest after today. */
  next?: TfsIterationView;
}

export interface ListIterationsParams {
  project: string;
}

export interface QueryWorkItemsParams {
  areaPath?: string;
  assignedTo?: string;
  changedSince?: string;
  /** Closed date on or after this day (`YYYY-MM-DD`). */
  closedDateFrom?: string;
  /** Closed date on or before this day (`YYYY-MM-DD`, that day included). */
  closedDateTo?: string;
  iteration?: string;
  orderBy?: 'changed' | 'created' | 'priority';
  project?: string;
  states?: string[];
  /** Target date on or after this day (`YYYY-MM-DD`). */
  targetDateFrom?: string;
  /** Target date on or before this day (`YYYY-MM-DD`, that day included). */
  targetDateTo?: string;
  top?: number;
  types?: string[];
}

export interface GetWorkItemParams {
  ids: number[];
}

/** One field a creation cannot proceed without, with where a real value may come from. */
export interface TfsRequiredFieldView {
  /** Real picklist values TFS accepts; never guess one of these. */
  allowedValues?: string[];
  /** A default TFS itself declares; the user may adopt it as-is when they leave it unset. */
  defaultValue?: unknown;
  field: string;
  hint: string;
  label: string;
}

export interface CreateWorkItemParams {
  /** Field values keyed by TFS referenceName, limited to the type's metadata fields. */
  fields?: Record<string, unknown>;
  /** Parent work item id; its area/iteration/assignee/target date fill unset fields. */
  parentId?: number;
  project: string;
  title: string;
  type: string;
}

/** One field prefilled from a default TFS itself declares. */
export interface TfsDefaultedFieldView {
  field: string;
  label: string;
  value: unknown;
}

export interface CreatedWorkItemView {
  /** Fields filled from TFS's own declared defaults instead of the caller. */
  defaulted: string[];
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
  | { created?: undefined; defaulted?: TfsDefaultedFieldView[]; missing: TfsRequiredFieldView[] };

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
  listIterations: (params: ListIterationsParams) => Promise<TfsIterationsView>;
  listMyOpenItems: (params: ListMyOpenItemsParams) => Promise<TfsWorkItemList>;
  listProjects: () => Promise<TfsProjectView[]>;
  listWorkItemTypes: (params: ListWorkItemTypesParams) => Promise<TfsWorkItemTypeView[]>;
  queryWorkItems: (params: QueryWorkItemsParams) => Promise<TfsWorkItemList>;
}

/** Result domain only: what the tool read, nothing about the connection. */
export interface TfsToolState {
  createdWorkItem?: CreatedWorkItemView;
  defaultedFields?: TfsDefaultedFieldView[];
  /** The iteration tree of the project read by listIterations. */
  iterations?: TfsIterationView[];
  missingFields?: TfsRequiredFieldView[];
  projects?: TfsProjectView[];
  pullRequest?: PullRequestView;
  truncated?: boolean;
  workItems?: TfsWorkItemView[];
  workItemTypes?: TfsWorkItemTypeView[];
}
