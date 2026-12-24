/**
 * NAS (SMB) sources (CUST-031).
 *
 * An admin registers an SMB share as a NAS source in the admin console; a user
 * binds a directory of that share to a knowledge base and the sync engine
 * mirrors that directory into the library (original bytes go to object
 * storage, `files.source = 'nas'`). The NAS stays the source of truth and the
 * local copy is only an index.
 *
 * Timestamps cross the wire as ISO strings — the server serializes `Date`
 * values before returning a source, binding or link to a client.
 */

/** SMB dialect the source negotiates; `auto` lets the client pick the highest. */
export type NasProtocol = 'auto' | 'smb2' | 'smb3';

/** Result of the last connection test. `untested` until the first probe runs. */
export type NasSourceStatus = 'ok' | 'error' | 'untested';

/**
 * File type groups a binding can pull. Each group maps to a set of file
 * extensions on the server (documents, PDF, spreadsheets, presentations,
 * images, media).
 */
export type NasFileTypeGroup =
  'documents' | 'pdf' | 'spreadsheets' | 'presentations' | 'images' | 'media';

/** Lifecycle of a binding, as the sync card and the binding list show it. */
export type NasBindingStatus = 'pending' | 'syncing' | 'idle' | 'paused' | 'error';

/** A NAS source as returned to the admin console. Never carries the password. */
export interface NasSourceItem {
  /** Directory inside the share; '' is the share root. */
  basePath: string;
  createdAt: string;
  host: string;
  id: string;
  lastCheckedAt?: string | null;
  lastError?: string | null;
  name: string;
  port: number;
  protocol: NasProtocol;
  share: string;
  status: NasSourceStatus;
  updatedAt: string;
  username: string;
}

/**
 * Admin-console view of a source: adds whether a stored credential exists and,
 * once any binding has completed a sync, the most recent run's time and counters.
 * The password itself is write-only and never leaves the server.
 */
export type NasSourceItemView = NasSourceItem & {
  /** Files added by the most recent sync across this source's bindings. */
  added?: number;
  credentialConfigured: boolean;
  /** ISO timestamp of the most recent sync across this source's bindings. */
  lastSyncAt?: string | null;
  /** Files removed by the most recent sync across this source's bindings. */
  removed?: number;
  /** Files updated by the most recent sync across this source's bindings. */
  updated?: number;
};

/**
 * Create / edit payload for a source.
 *
 * `password` is write-only: an edit that omits it or sends '' keeps the stored
 * ciphertext unchanged.
 */
export interface NasSourceInput {
  basePath?: string;
  host: string;
  name: string;
  password?: string;
  port?: number;
  protocol?: NasProtocol;
  share: string;
  username: string;
}

/** One directory entry listed during a connection test or directory browse. */
export interface NasDirectoryEntry {
  isDir: boolean;
  mtime?: string;
  name: string;
  /** Path relative to the share root, `/`-separated, no leading `/`. */
  path: string;
  size?: number;
}

/** Outcome of a connection test against the source's share and `basePath`. */
export interface NasConnectionTestResult {
  /** Whether the configured basePath exists inside the share. */
  basePathExists?: boolean;
  /** Directories found under the basePath, for the binding picker. */
  directories?: NasDirectoryEntry[];
  durationMs: number;
  message?: string;
  ok: boolean;
  /** Raw smbclient error, shown verbatim (e.g. `NT_STATUS_LOGON_FAILURE`). */
  rawError?: string;
}

/** Counters for one completed sync run, stored on the binding as `stats`. */
export interface NasSyncStats {
  added: number;
  durationMs?: number;
  failed: number;
  failures?: { path: string; message: string }[];
  finishedAt?: string;
  removed: number;
  skipped: number;
  /** Files over the parse size limit, neither downloaded nor stored. */
  skippedFiles?: { path: string; size: number; reason: 'too_large' }[];
  updated: number;
}

/** A binding between one NAS directory and one knowledge base. */
export interface NasBindingItem {
  createdAt: string;
  fileCount: number;
  fileTypes: NasFileTypeGroup[];
  /** Minutes between automatic syncs; 0 runs only on demand. */
  frequencyMinutes: number;
  id: string;
  includeSubfolders: boolean;
  knowledgeBaseId: string;
  lastError?: string | null;
  lastSyncAt?: string | null;
  nextSyncAt?: string | null;
  /** Directory inside the source's basePath; '' is the source root. */
  path: string;
  progress?: { done: number; total: number } | null;
  sourceId: string;
  sourceName?: string;
  stats?: NasSyncStats | null;
  status: NasBindingStatus;
  updatedAt: string;
}

/** Create / edit payload for a binding. */
export interface NasBindingInput {
  fileTypes: NasFileTypeGroup[];
  frequencyMinutes: number;
  includeSubfolders: boolean;
  knowledgeBaseId: string;
  path: string;
  sourceId: string;
}

/** Whether a linked file is synced, skipped, or its NAS copy is gone. */
export type NasFileLinkStatus = 'synced' | 'skipped' | 'removed';

/** One tracked file of a binding, keyed by its path relative to the binding. */
export interface NasFileLinkItem {
  bindingId: string;
  fileId?: string | null;
  id: string;
  lastSyncAt?: string | null;
  nasMtime?: string | null;
  nasSize?: number | null;
  /** Path relative to the binding's directory, `/`-separated, no leading `/`. */
  relativePath: string;
  skipReason?: string | null;
  sourceId: string;
  status: NasFileLinkStatus;
}
