import type {
  NasBindingItem,
  NasBindingStatus,
  NasDirectoryEntry,
  NasFileTypeGroup,
} from '@lobechat/types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

import { normalizeDayjsLocale } from '@/utils/dayjsLocale';

dayjs.extend(relativeTime);

/** Frequency options the binding step offers, in minutes; `0` means manual only. */
export const FREQUENCY_OPTIONS = [30, 60, 180, 1440, 0] as const;

/**
 * The keys these helpers hand back are typed unions rather than plain strings:
 * `t()` only accepts keys the resource types know, so a typo fails to compile
 * instead of rendering the key on screen.
 */
export type NasFrequencyKey =
  | 'nas.bind.frequency1h'
  | 'nas.bind.frequency30m'
  | 'nas.bind.frequency3h'
  | 'nas.bind.frequencyDaily'
  | 'nas.bind.frequencyManual';

export type NasFileTypeShortKey =
  | 'nas.bind.fileTypeShort.documents'
  | 'nas.bind.fileTypeShort.images'
  | 'nas.bind.fileTypeShort.media'
  | 'nas.bind.fileTypeShort.pdf'
  | 'nas.bind.fileTypeShort.presentations'
  | 'nas.bind.fileTypeShort.spreadsheets';

export type NasStatusKey =
  | 'nas.sync.statusDone'
  | 'nas.sync.statusError'
  | 'nas.sync.statusFirstSync'
  | 'nas.sync.statusPaused'
  | 'nas.sync.statusSyncing';

export type NasAutoScanKey =
  | 'nas.sync.autoScan1h'
  | 'nas.sync.autoScan30m'
  | 'nas.sync.autoScan3h'
  | 'nas.sync.autoScanDaily'
  | 'nas.sync.autoScanManual';

export type NasDurationKey =
  'nas.sync.durationMinutes' | 'nas.sync.durationMinutesSeconds' | 'nas.sync.durationSeconds';

/** Every key `bindingMetaParts` may ask for, file-type summaries included. */
export type NasBindingMetaKey =
  | NasFileTypeShortKey
  | NasFrequencyKey
  | 'nas.manage.excludeSubfolders'
  | 'nas.manage.includeSubfolders'
  | 'nas.manage.lastSync';

export const FREQUENCY_LABEL_KEYS: Record<number, NasFrequencyKey> = {
  0: 'nas.bind.frequencyManual',
  30: 'nas.bind.frequency30m',
  60: 'nas.bind.frequency1h',
  180: 'nas.bind.frequency3h',
  1440: 'nas.bind.frequencyDaily',
};

/** File-type groups the binding step offers, in the artboard's display order. */
export const FILE_TYPE_OPTIONS: {
  key:
    | 'nas.bind.fileTypeDocuments'
    | 'nas.bind.fileTypeImages'
    | 'nas.bind.fileTypeMedia'
    | 'nas.bind.fileTypePdf'
    | 'nas.bind.fileTypePresentations'
    | 'nas.bind.fileTypeSpreadsheets';
  value: NasFileTypeGroup;
}[] = [
  { key: 'nas.bind.fileTypeDocuments', value: 'documents' },
  { key: 'nas.bind.fileTypePdf', value: 'pdf' },
  { key: 'nas.bind.fileTypeSpreadsheets', value: 'spreadsheets' },
  { key: 'nas.bind.fileTypePresentations', value: 'presentations' },
  { key: 'nas.bind.fileTypeImages', value: 'images' },
  { key: 'nas.bind.fileTypeMedia', value: 'media' },
];

export const DEFAULT_FILE_TYPES: NasFileTypeGroup[] = [
  'documents',
  'pdf',
  'spreadsheets',
  'presentations',
];

/** The short file-type summary a binding row shows: 文档 / PDF / 表格 / 演示 / 图片 / 音视频. */
const FILE_TYPE_SUMMARY_KEYS: Record<NasFileTypeGroup, NasFileTypeShortKey> = {
  documents: 'nas.bind.fileTypeShort.documents',
  images: 'nas.bind.fileTypeShort.images',
  media: 'nas.bind.fileTypeShort.media',
  pdf: 'nas.bind.fileTypeShort.pdf',
  presentations: 'nas.bind.fileTypeShort.presentations',
  spreadsheets: 'nas.bind.fileTypeShort.spreadsheets',
};

export const fileTypeSummary = (
  fileTypes: NasFileTypeGroup[],
  translate: (key: NasFileTypeShortKey) => string,
): string =>
  FILE_TYPE_OPTIONS.filter(({ value }) => fileTypes.includes(value))
    .map(({ value }) => translate(FILE_TYPE_SUMMARY_KEYS[value]))
    .join('/');

/** Extension → file-type group, mirroring the server's `EXTENSIONS_BY_GROUP`. */
const EXTENSION_GROUPS: Record<string, NasFileTypeGroup> = {
  csv: 'spreadsheets',
  doc: 'documents',
  docx: 'documents',
  epub: 'documents',
  gif: 'images',
  jpeg: 'images',
  jpg: 'images',
  m4a: 'media',
  markdown: 'documents',
  md: 'documents',
  mov: 'media',
  mp3: 'media',
  mp4: 'media',
  pdf: 'pdf',
  png: 'images',
  ppt: 'presentations',
  pptx: 'presentations',
  rtf: 'documents',
  txt: 'documents',
  wav: 'media',
  webp: 'images',
  xls: 'spreadsheets',
  xlsx: 'spreadsheets',
};

/** The group a file name is imported as, or `undefined` for an extension no group covers. */
export const fileTypeGroupOf = (name: string): NasFileTypeGroup | undefined => {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return EXTENSION_GROUPS[name.slice(dot + 1).toLowerCase()];
};

/** Non-directory entries of one listing — the closest "about N files" a single call can give. */
export const countFilesIn = (entries: NasDirectoryEntry[] | undefined): number | undefined =>
  entries?.filter((entry) => !entry.isDir).length;

/** Files of one listing that at least one chosen group would import. */
export const countImportableFiles = (
  entries: NasDirectoryEntry[] | undefined,
  groups: NasFileTypeGroup[],
): number | undefined => {
  if (!entries) return undefined;
  return entries.filter((entry) => {
    if (entry.isDir) return false;
    const group = fileTypeGroupOf(entry.name);
    return group ? groups.includes(group) : false;
  }).length;
};

/** Subdirectories of one listing. */
export const countSubdirsIn = (entries: NasDirectoryEntry[] | undefined): number | undefined =>
  entries?.filter((entry) => entry.isDir).length;

/** `{ done, total }` → 0..100, `undefined` until the first scan has discovered files. */
export const progressPercent = (progress?: { done: number; total: number } | null): number => {
  if (!progress || progress.total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((progress.done / progress.total) * 100)));
};

export const normalizeNasPath = (value: string | null | undefined): string =>
  (value ?? '')
    .trim()
    .split(/[\\/]+/)
    .filter((segment) => segment && segment !== '.')
    .join('/');

/**
 * `/knowledge` for a stored share-relative path, prefixed by the source's base
 * directory. An empty binding path is the source's base directory itself.
 */
export const displayBindingPath = (basePath: string | null | undefined, path: string): string => {
  const segments = [normalizeNasPath(basePath), normalizeNasPath(path)].filter(Boolean);
  return `/${segments.join('/')}`;
};

/**
 * The binding path the server expects: relative to the source's basePath, no
 * leading slash. The directory tree lists entries relative to the share root,
 * so the source's basePath prefix is dropped here.
 */
export const stripSourceBasePath = (
  basePath: string | null | undefined,
  path: string | null | undefined,
): string => {
  const base = normalizeNasPath(basePath);
  const full = normalizeNasPath(path);
  if (!base) return full;
  if (full === base) return '';
  return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : full;
};

export const isActiveStatus = (status: NasBindingStatus): boolean =>
  status === 'syncing' || status === 'pending';

/** The tag shown next to the sync card title. */
export const bindingStatusTag = (
  status: NasBindingStatus,
  hasSynced: boolean,
): { color?: 'error' | 'info' | 'success'; key: NasStatusKey } => {
  switch (status) {
    case 'syncing': {
      return {
        color: 'info',
        key: hasSynced ? 'nas.sync.statusSyncing' : 'nas.sync.statusFirstSync',
      };
    }
    case 'pending': {
      return { color: 'info', key: 'nas.sync.statusFirstSync' };
    }
    case 'idle': {
      return { color: 'success', key: 'nas.sync.statusDone' };
    }
    case 'paused': {
      return { key: 'nas.sync.statusPaused' };
    }
    case 'error': {
      return { color: 'error', key: 'nas.sync.statusError' };
    }
  }
};

/** Repeat scan label shown next to a binding: `scans every 30 minutes` etc. */
export const autoScanKey = (frequencyMinutes: number): NasAutoScanKey => {
  switch (frequencyMinutes) {
    case 30: {
      return 'nas.sync.autoScan30m';
    }
    case 60: {
      return 'nas.sync.autoScan1h';
    }
    case 180: {
      return 'nas.sync.autoScan3h';
    }
    case 1440: {
      return 'nas.sync.autoScanDaily';
    }
    default: {
      return 'nas.sync.autoScanManual';
    }
  }
};

/** Last path segment, for showing a skipped file's name without its directory. */
export const baseName = (path: string | null | undefined): string =>
  (path ?? '').split(/[\\/]/).findLast(Boolean) ?? '';

/** 2 分 31 秒 / 31 秒 for a finished sync's durationMs. */
export const formatDurationMs = (
  durationMs: number | null | undefined,
  translate: (key: NasDurationKey, options?: Record<string, number>) => string,
): string => {
  if (durationMs == null || durationMs < 0) return '';
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return translate('nas.sync.durationSeconds', { count: seconds });
  return seconds > 0
    ? translate('nas.sync.durationMinutesSeconds', { minutes, seconds })
    : translate('nas.sync.durationMinutes', { count: minutes });
};

/** "2 minutes ago", localised with the page language. */
export const formatRelativeTime = (value: string | null | undefined, locale?: string) => {
  if (!value) return '';
  const date = dayjs(value);
  if (!date.isValid()) return '';
  return (locale ? date.locale(normalizeDayjsLocale(locale)) : date).fromNow();
};

/** The base dir the directory tree starts at, e.g. `\\192.168.1.20\design`. */
export const shareRootLabel = (host: string, share: string): string => `\\\\${host}\\${share}`;

/** The directory tree row's `path` for the source's base directory (e.g. `/knowledge`). */
export const treeBasePath = (basePath: string | null | undefined): string => {
  const normalized = normalizeNasPath(basePath);
  return normalized ? `/${normalized}` : '/';
};

/** A thrown error's message, for the toasts and the inline errors. */
export const errorMessageOf = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' ? message : '';
};

/** The binding row's summary line: 每 30 分钟 · 含子目录 · 文档/PDF/表格/演示 · 上次同步 2 分钟前. */
export const bindingMetaParts = (
  binding: NasBindingItem,
  translate: (key: NasBindingMetaKey, options?: Record<string, string>) => string,
  locale?: string,
): string[] => {
  const parts: string[] = [];
  if (binding.frequencyMinutes > 0) {
    parts.push(
      translate(FREQUENCY_LABEL_KEYS[binding.frequencyMinutes] ?? 'nas.bind.frequencyManual'),
    );
  } else {
    parts.push(translate('nas.bind.frequencyManual'));
  }
  parts.push(
    binding.includeSubfolders
      ? translate('nas.manage.includeSubfolders')
      : translate('nas.manage.excludeSubfolders'),
  );
  parts.push(fileTypeSummary(binding.fileTypes, translate));
  if (binding.lastSyncAt) {
    parts.push(
      translate('nas.manage.lastSync', {
        time: formatRelativeTime(binding.lastSyncAt, locale),
      }),
    );
  }
  return parts;
};
