import type {
  NasConnectionTestResult,
  NasProtocol,
  NasSourceInput,
  NasSourceItemView,
  NasSourceStatus,
} from '@lobechat/types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

import { normalizeDayjsLocale } from '@/utils/dayjsLocale';

dayjs.extend(relativeTime);

export const NAS_PROTOCOLS: NasProtocol[] = ['auto', 'smb2', 'smb3'];

export const DEFAULT_PORT = '445';

/** The form draft. The password always starts empty: a saved one never comes back. */
export interface NasSourceDraft {
  basePath: string;
  host: string;
  name: string;
  /** Plaintext the admin is typing; never seeded from the stored source. */
  password: string;
  /** Kept as a string so a half-typed or empty port stays editable. */
  port: string;
  protocol: NasProtocol;
  share: string;
  username: string;
}

export const toDraft = (source?: NasSourceItemView): NasSourceDraft => ({
  // The form shows the share-relative path with the leading slash the artboard
  // uses; `normalizeBasePathInput` strips it again before it reaches the server.
  basePath: source?.basePath ? `/${source.basePath}` : '',
  host: source?.host ?? '',
  name: source?.name ?? '',
  password: '',
  port: String(source?.port ?? DEFAULT_PORT),
  protocol: source?.protocol ?? 'auto',
  share: source?.share ?? '',
  username: source?.username ?? '',
});

export const parsePort = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  const port = Number(trimmed);

  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined;
};

export type NasDraftIssue =
  'basePath' | 'host' | 'name' | 'password' | 'port' | 'share' | 'username';

const HOST_PATTERN = /^[A-Za-z0-9._-]+$/;

/** smbclient would reinterpret a slash, quote or control character in a path. */
const hasForbiddenSmbCharacter = (value: string) =>
  /[\\/"';]/.test(value) ||
  // oxlint-disable-next-line no-control-regex
  /[\u0000-\u001F]/.test(value) ||
  value.split(/[\\/]+/).includes('..');

/**
 * The first problem that blocks a save, or `undefined` when the draft can go to
 * the server. The server re-validates every rule; this only saves a round trip
 * and names the field the admin needs to fix.
 */
export const validateDraft = (
  draft: NasSourceDraft,
  options: { isEdit: boolean } = { isEdit: false },
): NasDraftIssue | undefined => {
  if (!draft.name.trim()) return 'name';

  const host = draft.host.trim();
  if (!host || !HOST_PATTERN.test(host)) return 'host';

  // An empty port means the server default (445).
  if (draft.port.trim() && parsePort(draft.port) === undefined) return 'port';

  const share = draft.share.trim();
  if (!share || hasForbiddenSmbCharacter(share)) return 'share';

  if (hasForbiddenSmbCharacter(normalizeBasePathInput(draft.basePath))) return 'basePath';

  if (!draft.username.trim()) return 'username';

  // An edit may leave the password blank: the stored ciphertext is kept.
  if (!options.isEdit && !draft.password) return 'password';

  return undefined;
};

/**
 * The basePath an admin types may carry the leading `/` the artboard shows
 * (`/knowledge`). The server treats paths as relative to the share root, so
 * drop the slash and any duplicate separators before saving, testing or listing.
 */
export const normalizeBasePathInput = (value: string): string =>
  value
    .trim()
    .split(/[\\/]+/)
    .filter((segment) => segment && segment !== '.')
    .join('/');

/** Form → wire. `password` only travels when the admin typed a new one. */
export const toInput = (draft: NasSourceDraft): NasSourceInput => ({
  basePath: normalizeBasePathInput(draft.basePath),
  host: draft.host.trim(),
  name: draft.name.trim(),
  password: draft.password || undefined,
  port: parsePort(draft.port),
  protocol: draft.protocol,
  share: draft.share.trim(),
  username: draft.username.trim(),
});

/**
 * The connection-test input. An edit that leaves the stored credential alone
 * is probed by id so the server decrypts the saved password; anything else (a
 * new password, a new source) travels as `draft`.
 */
export const toTestInput = (
  draft: NasSourceDraft,
  source?: NasSourceItemView,
): { draft?: NasSourceInput; id?: string } => {
  if (source?.credentialConfigured && !draft.password) return { id: source.id };
  return { draft: toInput(draft) };
};

/**
 * The directory-listing input, following the same rule as the connection
 * test: the stored source is addressed by id unless a new password was typed.
 */
export const toDirectoryInput = (
  draft: NasSourceDraft,
  source?: NasSourceItemView,
): { draft?: NasSourceInput; sourceId?: string } => {
  if (source?.credentialConfigured && !draft.password) return { sourceId: source.id };
  return { draft: toInput(draft) };
};

/** `/knowledge` for the list row; an empty basePath means the share root (`/`). */
export const displayBasePath = (basePath: string): string =>
  `/${normalizeBasePathInput(basePath ?? '')}`;

/** The share-relative binding path joined onto the source's base directory. */
export const displayBindingPath = (basePath: string, path: string): string => {
  const segments = [
    normalizeBasePathInput(basePath ?? ''),
    normalizeBasePathInput(path ?? ''),
  ].filter(Boolean);

  return `/${segments.join('/')}`;
};

export const displayHostPort = (source: Pick<NasSourceItemView, 'host' | 'port'>): string =>
  `${source.host}:${source.port}`;

const STATUS_LABEL_KEYS = {
  error: 'nasSources.status.error',
  ok: 'nasSources.status.ok',
  untested: 'nasSources.status.untested',
} as const;

export const statusLabelKey = (status: NasSourceStatus) => STATUS_LABEL_KEYS[status];

/** Tag colour per status: connected is green, a failed credential is red. */
export const statusColor = (status: NasSourceStatus): string | undefined => {
  if (status === 'ok') return 'success';
  if (status === 'error') return 'error';
  return undefined;
};

const PROTOCOL_LABEL_KEYS = {
  auto: 'nasSources.form.protocolAuto',
  smb2: 'nasSources.form.protocolSmb2',
  smb3: 'nasSources.form.protocolSmb3',
} as const;

export const protocolLabelKey = (protocol: NasProtocol) => PROTOCOL_LABEL_KEYS[protocol];

export interface NasSourceSummary {
  error: number;
  ok: number;
  total: number;
  untested: number;
}

export const summarizeSources = (sources: NasSourceItemView[]): NasSourceSummary => {
  const summary: NasSourceSummary = { error: 0, ok: 0, total: sources.length, untested: 0 };

  for (const source of sources) {
    if (source.status === 'ok') summary.ok += 1;
    else if (source.status === 'error') summary.error += 1;
    else summary.untested += 1;
  }

  return summary;
};

/** "2 minutes ago", localised with the page language. */
export const formatRelativeTime = (value: string | null | undefined, locale?: string) => {
  if (!value) return '';
  const date = dayjs(value);
  if (!date.isValid()) return '';

  return (locale ? date.locale(normalizeDayjsLocale(locale)) : date).fromNow();
};

/**
 * Sync counters a row can show. The S2 source view does not carry them yet, so
 * they stay optional: a row without `lastSyncAt` reads "never synced", and the
 * counters appear once the server includes them.
 */
export interface NasSourceSyncInfo {
  added?: number;
  lastSyncAt?: string | null;
  removed?: number;
  updated?: number;
}

export type NasSourceRow = NasSourceItemView & NasSourceSyncInfo;

export const toRow = (source: NasSourceItemView): NasSourceRow => source;

export interface NasRowSyncStats {
  added: number;
  removed: number;
  updated: number;
}

/** The counters under the sync time, or `undefined` when the row has none. */
export const rowSyncStats = (row: NasSourceRow): NasRowSyncStats | undefined => {
  if (row.added === undefined && row.updated === undefined && row.removed === undefined)
    return undefined;

  return { added: row.added ?? 0, removed: row.removed ?? 0, updated: row.updated ?? 0 };
};

/** How many child directories the success note names before folding the rest into a count. */
const MAX_LISTED_DIRECTORIES = 8;

export interface NasTestSummary {
  /** First-level directory names, capped for the note (empty when there are none). */
  directories: string[];
  /** How many first-level directories the share reported, listed or not. */
  directoryCount: number;
  durationMs: number;
  /** Directories left out of `directories` once the cap is reached. */
  hiddenCount: number;
  /** The server's human-readable outcome sentence. */
  message?: string;
  /** The raw smbclient failure, verbatim (e.g. `NT_STATUS_LOGON_FAILURE`). */
  rawError?: string;
}

/**
 * Everything the result banner shows, so the component only lays it out. A
 * failure keeps the raw smbclient text verbatim: it is the only diagnostic the
 * admin gets when the mapped sentence is not enough.
 */
export const summarizeTestResult = (result: NasConnectionTestResult): NasTestSummary => {
  const directories = (result.directories ?? [])
    .filter((entry) => entry.isDir)
    .map((entry) => entry.name);

  return {
    directories: directories.slice(0, MAX_LISTED_DIRECTORIES),
    directoryCount: directories.length,
    durationMs: result.durationMs,
    hiddenCount: Math.max(0, directories.length - MAX_LISTED_DIRECTORIES),
    message: result.message?.trim() || undefined,
    rawError: result.ok
      ? undefined
      : result.rawError?.trim() || result.message?.trim() || undefined,
  };
};

/** The raw smbclient line and the mapped sentence, without repeating either. */
export const testFailureText = (summary: Pick<NasTestSummary, 'message' | 'rawError'>): string => {
  const raw = summary.rawError?.trim();
  const message = summary.message?.trim();

  if (raw && message && raw !== message) return `${raw} · ${message}`;
  return raw || message || '';
};

/** `2.31s` for a probe duration, as the artboard titles it. */
export const formatDuration = (durationMs: number): string =>
  `${(Math.max(0, durationMs) / 1000).toFixed(2)}s`;

/** Directory names joined the way the page language lists them. */
export const joinDirectoryNames = (names: string[], language?: string): string =>
  names.join(language?.toLowerCase().startsWith('zh') ? '、' : ', ');

/** A thrown error's message, for the toasts and the failure banners. */
export const errorMessageOf = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;

  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' ? message : '';
};
