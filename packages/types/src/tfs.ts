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

/** One TFS resource row of the composer's resource picker. */
export interface TfsResource {
  acceptanceCriteria?: string;
  areaPath?: string;
  assignedTo?: string;
  description?: string;
  id: number;
  iterationPath?: string;
  state?: string;
  title?: string;
  workItemType?: string;
}

export interface TfsResourcePage {
  items: TfsResource[];
  /** More TFS resources matched than the page allowed; narrow the search. */
  truncated: boolean;
}

/**
 * One file attached to a work item — either an `AttachedFile` relation or an
 * image pasted into the description.
 *
 * A document and an image both arrive as a stored file (`fileId`) the turn
 * attaches: the send path reads the document's text and, when it is too long to
 * inline, previews it and lets the model page through with `readAttachment`.
 * The text is therefore never carried here — that would cap the document and
 * leave no handle to read past the cap.
 */
export interface TfsUserStoryAttachment {
  /** Always empty: text arrives through the stored file, not this field. */
  content: string;
  /** The stored file this turn attaches, for a document or image. */
  fileId?: string;
  /** The stored file's mime type; `image/*` ones also render as images. */
  mimeType?: string;
  name: string;
  /** Stored byte size, so the composer chip shows the file's real size rather than 0. */
  size?: number;
  /** Renderable url of the stored file. */
  url?: string;
}
