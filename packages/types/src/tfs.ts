export interface TfsCredentials {
  authType: 'ntlm' | 'pat';
  secret: string;
  username: string;
}

export interface TfsConnectionStatus {
  collectionUrl: string | null;
  configured: boolean;
  hasBinding: boolean;
  identity: { login: string; updatedAt: string } | null;
}

export interface TfsProject {
  id: string;
  name: string;
}

export interface TfsRepository {
  defaultBranch?: string;
  id: string;
  name: string;
  project: TfsProject;
  remoteUrl: string;
}

export interface TfsPage<T> {
  items: T[];
  next?: string;
}

export interface TfsReadItem {
  detail?: string;
  id: string;
  label: string;
  logId?: number;
  state?: string;
  url?: string;
}

export interface TfsReadResult {
  items: TfsReadItem[];
  next?: string;
}

/** One User Story row of the composer's scenario picker. */
export interface TfsUserStory {
  acceptanceCriteria?: string;
  areaPath?: string;
  assignedTo?: string;
  description?: string;
  id: number;
  iterationPath?: string;
  state?: string;
  title?: string;
}

export interface TfsUserStoryPage {
  items: TfsUserStory[];
  /** More User Stories matched than the page allowed; narrow the search. */
  truncated: boolean;
}

/** One document attached to a User Story, already parsed to plain text. */
export interface TfsUserStoryAttachment {
  content: string;
  name: string;
}
