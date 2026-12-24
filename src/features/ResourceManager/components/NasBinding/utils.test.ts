import type { NasBindingItem, NasDirectoryEntry } from '@lobechat/types';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  autoScanKey,
  baseName,
  bindingMetaParts,
  bindingStatusTag,
  countFilesIn,
  countImportableFiles,
  countSubdirsIn,
  DEFAULT_FILE_TYPES,
  displayBindingPath,
  errorMessageOf,
  FILE_TYPE_OPTIONS,
  fileTypeGroupOf,
  fileTypeSummary,
  formatDurationMs,
  formatRelativeTime,
  FREQUENCY_LABEL_KEYS,
  FREQUENCY_OPTIONS,
  isActiveStatus,
  normalizeNasPath,
  progressPercent,
  shareRootLabel,
  stripSourceBasePath,
  treeBasePath,
} from './utils';

const entry = (name: string, isDir = false): NasDirectoryEntry => ({
  isDir,
  name,
  path: isDir ? `knowledge/${name}` : `knowledge/${name}`,
});

/** The identity translator: a test asserts which key is asked for, not its wording. */
const keyOf = (key: string) => key;

describe('frequency options', () => {
  it('offers the five intervals the spec lists, manual last', () => {
    expect(FREQUENCY_OPTIONS).toEqual([30, 60, 180, 1440, 0]);
  });

  it('labels every option and nothing else', () => {
    for (const minutes of FREQUENCY_OPTIONS) {
      expect(FREQUENCY_LABEL_KEYS[minutes]).toMatch(/^nas\.bind\.frequency/);
    }
  });
});

describe('file type groups', () => {
  it('maps each offered option to a group', () => {
    expect(FILE_TYPE_OPTIONS.map((option) => option.value)).toEqual([
      'documents',
      'pdf',
      'spreadsheets',
      'presentations',
      'images',
      'media',
    ]);
  });

  it('defaults to the four text-ish groups, leaving images and media off', () => {
    expect(DEFAULT_FILE_TYPES).toEqual(['documents', 'pdf', 'spreadsheets', 'presentations']);
    expect(DEFAULT_FILE_TYPES).not.toContain('images');
    expect(DEFAULT_FILE_TYPES).not.toContain('media');
  });

  it('mirrors the server extension map', () => {
    expect(fileTypeGroupOf('a.docx')).toBe('documents');
    expect(fileTypeGroupOf('a.MD')).toBe('documents');
    expect(fileTypeGroupOf('a.epub')).toBe('documents');
    expect(fileTypeGroupOf('a.pdf')).toBe('pdf');
    expect(fileTypeGroupOf('a.xlsx')).toBe('spreadsheets');
    expect(fileTypeGroupOf('a.csv')).toBe('spreadsheets');
    expect(fileTypeGroupOf('a.pptx')).toBe('presentations');
    expect(fileTypeGroupOf('a.PNG')).toBe('images');
    expect(fileTypeGroupOf('a.mp4')).toBe('media');
    expect(fileTypeGroupOf('a.zip')).toBeUndefined();
    expect(fileTypeGroupOf('noext')).toBeUndefined();
    expect(fileTypeGroupOf('.gitignore')).toBeUndefined();
  });

  it('summarises in the artboard display order regardless of input order', () => {
    expect(fileTypeSummary(['pdf', 'documents'], keyOf)).toBe(
      'nas.bind.fileTypeShort.documents/nas.bind.fileTypeShort.pdf',
    );
    expect(fileTypeSummary([], keyOf)).toBe('');
  });
});

describe('directory counts', () => {
  const entries = [
    entry('报销流程', true),
    entry('制度文件', true),
    entry('说明.docx'),
    entry('照片.png'),
    entry('归档.zip'),
  ];

  it('leaves a count unknown until the listing arrives', () => {
    expect(countFilesIn(undefined)).toBeUndefined();
    expect(countImportableFiles(undefined, DEFAULT_FILE_TYPES)).toBeUndefined();
    expect(countSubdirsIn(undefined)).toBeUndefined();
  });

  it('counts files and subdirectories separately', () => {
    expect(countFilesIn(entries)).toBe(3);
    expect(countSubdirsIn(entries)).toBe(2);
  });

  it('counts only the files a chosen group would import', () => {
    // The untouched zip belongs to no group, so it is never counted.
    expect(countImportableFiles(entries, DEFAULT_FILE_TYPES)).toBe(1);
    expect(countImportableFiles(entries, [...DEFAULT_FILE_TYPES, 'images'])).toBe(2);
    expect(countImportableFiles(entries, [])).toBe(0);
  });
});

describe('progressPercent', () => {
  it('is 0 before the first scan has a total', () => {
    expect(progressPercent(null)).toBe(0);
    expect(progressPercent(undefined)).toBe(0);
    expect(progressPercent({ done: 5, total: 0 })).toBe(0);
  });

  it('rounds the ratio and clamps out-of-range input', () => {
    expect(progressPercent({ done: 86, total: 128 })).toBe(67);
    expect(progressPercent({ done: 1, total: 3 })).toBe(33);
    expect(progressPercent({ done: 3, total: 3 })).toBe(100);
    expect(progressPercent({ done: 9, total: 3 })).toBe(100);
    expect(progressPercent({ done: -1, total: 3 })).toBe(0);
  });
});

describe('paths', () => {
  it('normalises separators, keeps inner slashes, drops leading and trailing ones', () => {
    expect(normalizeNasPath('/knowledge/报销流程/')).toBe('knowledge/报销流程');
    expect(normalizeNasPath('knowledge\\制度文件')).toBe('knowledge/制度文件');
    expect(normalizeNasPath('./a//b/')).toBe('a/b');
    expect(normalizeNasPath('  /a/b  ')).toBe('a/b');
    expect(normalizeNasPath(null)).toBe('');
    expect(normalizeNasPath('   ')).toBe('');
  });

  it('shows a binding path under its source base directory', () => {
    expect(displayBindingPath('knowledge', '报销流程')).toBe('/knowledge/报销流程');
    expect(displayBindingPath('/knowledge/', '/报销流程')).toBe('/knowledge/报销流程');
    // An empty binding path is the base directory itself.
    expect(displayBindingPath('knowledge', '')).toBe('/knowledge');
    expect(displayBindingPath('', '报销流程')).toBe('/报销流程');
    expect(displayBindingPath('', '')).toBe('/');
  });

  it('strips the base directory back off for the create call', () => {
    expect(stripSourceBasePath('knowledge', '/knowledge/报销流程')).toBe('报销流程');
    expect(stripSourceBasePath('/knowledge', 'knowledge/制度文件/A')).toBe('制度文件/A');
    expect(stripSourceBasePath('knowledge', '/knowledge')).toBe('');
    // A share root has no prefix to strip.
    expect(stripSourceBasePath('', '/报销流程')).toBe('报销流程');
  });

  it('starts the tree at the base directory, or the share root', () => {
    expect(treeBasePath('knowledge')).toBe('/knowledge');
    expect(treeBasePath('/knowledge/')).toBe('/knowledge');
    expect(treeBasePath('')).toBe('/');
    expect(treeBasePath(null)).toBe('/');
  });

  it('renders the share as a UNC path', () => {
    expect(shareRootLabel('192.168.1.20', 'office')).toBe('\\\\192.168.1.20\\office');
  });
});

describe('bindingStatusTag', () => {
  it('tells a first sync apart from a resync', () => {
    expect(bindingStatusTag('syncing', false)).toEqual({
      color: 'info',
      key: 'nas.sync.statusFirstSync',
    });
    expect(bindingStatusTag('syncing', true)).toEqual({
      color: 'info',
      key: 'nas.sync.statusSyncing',
    });
    expect(bindingStatusTag('pending', true).key).toBe('nas.sync.statusFirstSync');
  });

  it('has one tag per status', () => {
    expect(bindingStatusTag('idle', true)).toEqual({
      color: 'success',
      key: 'nas.sync.statusDone',
    });
    expect(bindingStatusTag('paused', true)).toEqual({ key: 'nas.sync.statusPaused' });
    expect(bindingStatusTag('error', true)).toEqual({
      color: 'error',
      key: 'nas.sync.statusError',
    });
  });

  it('polls exactly the two active statuses', () => {
    expect(isActiveStatus('syncing')).toBe(true);
    expect(isActiveStatus('pending')).toBe(true);
    expect(isActiveStatus('idle')).toBe(false);
    expect(isActiveStatus('paused')).toBe(false);
    expect(isActiveStatus('error')).toBe(false);
  });
});

describe('autoScanKey', () => {
  it('names each interval the step offers', () => {
    expect(autoScanKey(30)).toBe('nas.sync.autoScan30m');
    expect(autoScanKey(60)).toBe('nas.sync.autoScan1h');
    expect(autoScanKey(180)).toBe('nas.sync.autoScan3h');
    expect(autoScanKey(1440)).toBe('nas.sync.autoScanDaily');
    expect(autoScanKey(0)).toBe('nas.sync.autoScanManual');
    // A value the step never offers still reads as manual rather than blank.
    expect(autoScanKey(7)).toBe('nas.sync.autoScanManual');
  });
});

describe('formatDurationMs', () => {
  it('reads as seconds below a minute, then minutes and seconds', () => {
    expect(formatDurationMs(31_000, keyOf)).toBe('nas.sync.durationSeconds');
    expect(formatDurationMs(0, keyOf)).toBe('nas.sync.durationSeconds');
    expect(formatDurationMs(60_000, keyOf)).toBe('nas.sync.durationMinutes');
    expect(formatDurationMs(151_000, keyOf)).toBe('nas.sync.durationMinutesSeconds');
  });

  it('passes the numbers the labels interpolate', () => {
    const calls: { key: string; options?: Record<string, number> }[] = [];
    formatDurationMs(151_000, (key, options) => {
      calls.push({ key, options });
      return key;
    });
    expect(calls[0].options).toEqual({ minutes: 2, seconds: 31 });
  });

  it('is blank when the server sent no duration', () => {
    expect(formatDurationMs(undefined, keyOf)).toBe('');
    expect(formatDurationMs(null, keyOf)).toBe('');
    expect(formatDurationMs(-1, keyOf)).toBe('');
  });
});

describe('baseName', () => {
  it('takes the last segment of either separator', () => {
    expect(baseName('knowledge/报销流程/a.docx')).toBe('a.docx');
    expect(baseName('knowledge\\a.docx')).toBe('a.docx');
    expect(baseName('a.docx')).toBe('a.docx');
    expect(baseName('')).toBe('');
    expect(baseName(null)).toBe('');
  });
});

describe('formatRelativeTime', () => {
  // The SPA loads dayjs locales lazily at boot; without them `fromNow()` stays English.
  beforeAll(async () => {
    await import('dayjs/locale/zh-cn');
    await import('dayjs/locale/en');
  });

  it('is blank without a timestamp', () => {
    expect(formatRelativeTime(null)).toBe('');
    expect(formatRelativeTime(undefined)).toBe('');
    expect(formatRelativeTime('not-a-date')).toBe('');
  });

  it('renders a past timestamp as a relative phrase', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeTime(twoHoursAgo, 'zh-CN')).toContain('小时');
    expect(formatRelativeTime(twoHoursAgo, 'en-US')).toContain('hours');
  });
});

describe('errorMessageOf', () => {
  it('prefers the thrown message, then a string, then an object message', () => {
    expect(errorMessageOf(new Error('NT_STATUS_LOGON_FAILURE'))).toBe('NT_STATUS_LOGON_FAILURE');
    expect(errorMessageOf('boom')).toBe('boom');
    expect(errorMessageOf({ message: 'wrapped' })).toBe('wrapped');
  });

  it('returns an empty string for anything unreadable', () => {
    expect(errorMessageOf(null)).toBe('');
    expect(errorMessageOf(undefined)).toBe('');
    expect(errorMessageOf(new Error(''))).toBe('');
    expect(errorMessageOf({ message: 42 })).toBe('');
  });
});

describe('bindingMetaParts', () => {
  const binding = {
    fileTypes: ['documents', 'pdf'],
    frequencyMinutes: 30,
    includeSubfolders: true,
    lastSyncAt: null,
  } as unknown as NasBindingItem;

  it('reads as frequency, recursion and file types', () => {
    expect(bindingMetaParts(binding, keyOf)).toEqual([
      'nas.bind.frequency30m',
      'nas.manage.includeSubfolders',
      'nas.bind.fileTypeShort.documents/nas.bind.fileTypeShort.pdf',
    ]);
  });

  it('adds the last sync once there is one', () => {
    const synced = { ...binding, lastSyncAt: new Date(Date.now() - 60_000).toISOString() };
    const parts = bindingMetaParts(synced, (key) => key, 'zh-CN');
    expect(parts.at(-1)).toBe('nas.manage.lastSync');
    expect(parts).toHaveLength(4);
  });

  it('says manual only, and not subfolders, when the binding says so', () => {
    const manual = { ...binding, frequencyMinutes: 0, includeSubfolders: false };
    expect(bindingMetaParts(manual, keyOf).slice(0, 2)).toEqual([
      'nas.bind.frequencyManual',
      'nas.manage.excludeSubfolders',
    ]);
  });
});
