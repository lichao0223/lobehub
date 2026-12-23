import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import {
  displayBasePath,
  displayBindingPath,
  displayHostPort,
  errorMessageOf,
  formatDuration,
  formatRelativeTime,
  joinDirectoryNames,
  NAS_PROTOCOLS,
  type NasSourceDraft,
  normalizeBasePathInput,
  parsePort,
  protocolLabelKey,
  rowSyncStats,
  statusColor,
  statusLabelKey,
  summarizeSources,
  summarizeTestResult,
  testFailureText,
  toDirectoryInput,
  toDraft,
  toInput,
  toRow,
  toTestInput,
  validateDraft,
} from './utils';

const baseDraft = (overrides: Partial<NasSourceDraft> = {}): NasSourceDraft => ({
  basePath: '/knowledge',
  host: '192.168.1.10',
  name: '公司文件柜',
  password: 'secret',
  port: '445',
  protocol: 'auto',
  share: 'office',
  username: 'svc_lobehub',
  ...overrides,
});

describe('toDraft', () => {
  it('starts empty for a new source and never carries a password', () => {
    const draft = toDraft();

    expect(draft).toEqual({
      basePath: '',
      host: '',
      name: '',
      password: '',
      port: '445',
      protocol: 'auto',
      share: '',
      username: '',
    });
  });

  it('edits an existing source with the base path shown behind a slash and a blank password', () => {
    const draft = toDraft({
      basePath: 'knowledge',
      createdAt: '2026-12-14T04:56:00.000Z',
      credentialConfigured: true,
      host: '192.168.1.10',
      id: 'src_1',
      name: '公司文件柜',
      port: 445,
      protocol: 'smb2',
      share: 'office',
      status: 'ok',
      updatedAt: '2026-12-14T04:56:00.000Z',
      username: 'svc_lobehub',
    });

    expect(draft.basePath).toBe('/knowledge');
    expect(draft.password).toBe('');
    expect(draft.protocol).toBe('smb2');
  });
});

describe('normalizeBasePathInput / displayBasePath', () => {
  it('strips the leading slash and duplicate separators the form allows', () => {
    expect(normalizeBasePathInput('/knowledge/')).toBe('knowledge');
    expect(normalizeBasePathInput('//knowledge//reports')).toBe('knowledge/reports');
    expect(normalizeBasePathInput('knowledge\\reports')).toBe('knowledge/reports');
    expect(normalizeBasePathInput('/')).toBe('');
    expect(normalizeBasePathInput('  /./a/  ')).toBe('a');
  });

  it('renders the share root as a single slash', () => {
    expect(displayBasePath('')).toBe('/');
    expect(displayBasePath('knowledge')).toBe('/knowledge');
  });

  it('joins a binding path onto the source base directory', () => {
    expect(displayBindingPath('knowledge', '报销流程')).toBe('/knowledge/报销流程');
    expect(displayBindingPath('', 'docs')).toBe('/docs');
    expect(displayBindingPath('knowledge', '')).toBe('/knowledge');
    expect(displayBindingPath('', '')).toBe('/');
  });
});

describe('parsePort', () => {
  it('accepts only an integer in range and treats blank as the server default', () => {
    expect(parsePort('')).toBeUndefined();
    expect(parsePort('  ')).toBeUndefined();
    expect(parsePort('445')).toBe(445);
    expect(parsePort(' 1 ')).toBe(1);
    expect(parsePort('65535')).toBe(65_535);
    expect(parsePort('0')).toBeUndefined();
    expect(parsePort('65536')).toBeUndefined();
    expect(parsePort('44.5')).toBeUndefined();
    expect(parsePort('abc')).toBeUndefined();
  });
});

describe('validateDraft', () => {
  it('accepts a complete draft', () => {
    expect(validateDraft(baseDraft())).toBeUndefined();
  });

  it('names the first field that blocks a save', () => {
    expect(validateDraft(baseDraft({ name: '  ' }))).toBe('name');
    expect(validateDraft(baseDraft({ host: '' }))).toBe('host');
    expect(validateDraft(baseDraft({ host: 'nas.local/evil' }))).toBe('host');
    expect(validateDraft(baseDraft({ port: '0' }))).toBe('port');
    expect(validateDraft(baseDraft({ port: 'abc' }))).toBe('port');
    expect(validateDraft(baseDraft({ share: '' }))).toBe('share');
    expect(validateDraft(baseDraft({ share: 'bad share;' }))).toBe('share');
    expect(validateDraft(baseDraft({ basePath: '/../etc' }))).toBe('basePath');
    expect(validateDraft(baseDraft({ basePath: '/a"b' }))).toBe('basePath');
    expect(validateDraft(baseDraft({ username: '' }))).toBe('username');
    expect(validateDraft(baseDraft({ password: '' }))).toBe('password');
  });

  it('lets an edit leave the password blank but still requires one on create', () => {
    expect(validateDraft(baseDraft({ password: '' }), { isEdit: true })).toBeUndefined();
    expect(validateDraft(baseDraft({ password: '' }), { isEdit: false })).toBe('password');
  });

  it('accepts an empty port as 445', () => {
    expect(validateDraft(baseDraft({ port: '' }))).toBeUndefined();
  });
});

describe('toInput', () => {
  it('trims fields, drops the leading slash and omits a blank password', () => {
    const input = toInput(
      baseDraft({
        basePath: ' /knowledge/ ',
        host: ' 192.168.1.10 ',
        name: ' 文件柜 ',
        password: '',
        port: '1445',
        share: ' office ',
        username: ' svc ',
      }),
    );

    expect(input).toEqual({
      basePath: 'knowledge',
      host: '192.168.1.10',
      name: '文件柜',
      password: undefined,
      port: 1445,
      protocol: 'auto',
      share: 'office',
      username: 'svc',
    });
  });
});

describe('toTestInput / toDirectoryInput', () => {
  const stored = {
    basePath: 'knowledge',
    createdAt: '2026-12-14T04:56:00.000Z',
    credentialConfigured: true,
    host: '192.168.1.10',
    id: 'src_1',
    name: '文件柜',
    port: 445,
    protocol: 'auto' as const,
    share: 'office',
    status: 'ok' as const,
    updatedAt: '2026-12-14T04:56:00.000Z',
    username: 'svc',
  };

  it('probes a stored credential by id unless a new password was typed', () => {
    expect(toTestInput(baseDraft({ password: '' }), stored)).toEqual({ id: 'src_1' });
    expect(toTestInput(baseDraft({ password: '' }))).toEqual({ draft: expect.any(Object) });
    expect(toTestInput(baseDraft({ password: 'new' }), stored)).toEqual({
      draft: expect.objectContaining({ password: 'new' }),
    });
  });

  it('addresses a stored source by id when browsing directories too', () => {
    expect(toDirectoryInput(baseDraft({ password: '' }), stored)).toEqual({ sourceId: 'src_1' });
    expect(toDirectoryInput(baseDraft({ password: 'new' }), stored)).toEqual({
      draft: expect.objectContaining({ password: 'new' }),
    });
  });

  it('never sends the stored password back for a source without a stored credential', () => {
    const noCredential = { ...stored, credentialConfigured: false };
    expect(toTestInput(baseDraft({ password: 'typed' }), noCredential)).toEqual({
      draft: expect.objectContaining({ password: 'typed' }),
    });
  });
});

describe('status helpers', () => {
  it('maps each status to its tag colour and label key', () => {
    expect(statusColor('ok')).toBe('success');
    expect(statusColor('error')).toBe('error');
    expect(statusColor('untested')).toBeUndefined();

    expect(statusLabelKey('ok')).toBe('nasSources.status.ok');
    expect(statusLabelKey('error')).toBe('nasSources.status.error');
    expect(statusLabelKey('untested')).toBe('nasSources.status.untested');
  });

  it('labels every SMB protocol', () => {
    expect(NAS_PROTOCOLS).toEqual(['auto', 'smb2', 'smb3']);
    expect(NAS_PROTOCOLS.map((protocol) => protocolLabelKey(protocol))).toEqual([
      'nasSources.form.protocolAuto',
      'nasSources.form.protocolSmb2',
      'nasSources.form.protocolSmb3',
    ]);
  });

  it('counts sources per status for the card summary', () => {
    const sources = [
      { status: 'ok' as const },
      { status: 'ok' as const },
      { status: 'error' as const },
      { status: 'untested' as const },
    ];
    expect(summarizeSources(sources as never)).toEqual({ error: 1, ok: 2, total: 4, untested: 1 });
    expect(summarizeSources([] as never)).toEqual({ error: 0, ok: 0, total: 0, untested: 0 });
  });

  it('formats host and port', () => {
    expect(displayHostPort({ host: '192.168.1.10', port: 445 })).toBe('192.168.1.10:445');
  });
});

describe('summarizeTestResult / testFailureText', () => {
  it('lists first-level directories and caps how many it names', () => {
    const directories = Array.from({ length: 10 }, (_, index) => ({
      isDir: true,
      name: `dir-${index}`,
      path: `knowledge/dir-${index}`,
    }));

    const summary = summarizeTestResult({
      basePathExists: true,
      directories: [{ isDir: false, name: 'a.txt', path: 'knowledge/a.txt' }, ...directories],
      durationMs: 1120,
      message: 'SMB 连接成功。',
      ok: true,
    });

    expect(summary.directories).toHaveLength(8);
    expect(summary.directoryCount).toBe(10);
    expect(summary.hiddenCount).toBe(2);
    expect(summary.rawError).toBeUndefined();
  });

  it('keeps the raw smbclient failure next to the mapped sentence, without repeating it', () => {
    const summary = summarizeTestResult({
      durationMs: 2310,
      message: 'SMB 登录失败，请检查用户名和密码。',
      ok: false,
      rawError: 'session setup failed: NT_STATUS_LOGON_FAILURE',
    });

    expect(testFailureText(summary)).toBe(
      'session setup failed: NT_STATUS_LOGON_FAILURE · SMB 登录失败，请检查用户名和密码。',
    );

    expect(testFailureText({ message: 'only one', rawError: 'only one' })).toBe('only one');
    expect(testFailureText({ rawError: 'NT_STATUS_ACCESS_DENIED' })).toBe(
      'NT_STATUS_ACCESS_DENIED',
    );
    expect(testFailureText({})).toBe('');
  });

  it('does not treat the success sentence as a failure detail', () => {
    const summary = summarizeTestResult({ durationMs: 5, message: 'SMB 连接成功。', ok: true });
    expect(summary.message).toBe('SMB 连接成功。');
    expect(summary.rawError).toBeUndefined();
  });
});

describe('formatting helpers', () => {
  it('formats a probe duration in seconds', () => {
    expect(formatDuration(2310)).toBe('2.31s');
    expect(formatDuration(5)).toBe('0.01s');
    expect(formatDuration(-1)).toBe('0.00s');
  });

  it('joins directory names per language', () => {
    expect(joinDirectoryNames(['制度文件', '报销流程'], 'zh-CN')).toBe('制度文件、报销流程');
    expect(joinDirectoryNames(['policies', 'reports'], 'en-US')).toBe('policies, reports');
    expect(joinDirectoryNames([], 'zh-CN')).toBe('');
  });

  it('reads an error message from thrown values', () => {
    expect(errorMessageOf(new Error('boom'))).toBe('boom');
    expect(errorMessageOf('raw')).toBe('raw');
    expect(errorMessageOf({ message: 'trpc' })).toBe('trpc');
    expect(errorMessageOf(undefined)).toBe('');
  });

  it('formats a relative time in the page language', async () => {
    const previous = dayjs.locale();
    try {
      await import('dayjs/locale/zh-cn');
      const date = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      expect(formatRelativeTime(date, 'en-US')).toMatch(/minute/);
      expect(formatRelativeTime(date, 'zh-CN')).toContain('分钟');
      expect(formatRelativeTime(null, 'zh-CN')).toBe('');
      expect(formatRelativeTime('not a date', 'zh-CN')).toBe('');
    } finally {
      dayjs.locale(previous);
    }
  });
});

describe('row sync info', () => {
  it('returns undefined counters when the row carries none', () => {
    const source = {
      basePath: '',
      createdAt: '2026-12-14T04:56:00.000Z',
      credentialConfigured: true,
      host: '192.168.1.10',
      id: 'src_1',
      name: '文件柜',
      port: 445,
      protocol: 'auto' as const,
      share: 'office',
      status: 'ok' as const,
      updatedAt: '2026-12-14T04:56:00.000Z',
      username: 'svc',
    };

    expect(toRow(source)).toBe(source);
    expect(rowSyncStats(toRow(source))).toBeUndefined();
  });

  it('fills missing counters with zero once any counter is present', () => {
    const row = {
      added: 12,
      host: '192.168.1.10',
      id: 'src_1',
      lastSyncAt: '2026-12-16T00:00:00.000Z',
      port: 445,
      removed: 1,
    } as never;

    expect(rowSyncStats(row)).toEqual({ added: 12, removed: 1, updated: 0 });
  });
});
