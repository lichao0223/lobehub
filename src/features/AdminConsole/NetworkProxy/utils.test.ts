import { describe, expect, it } from 'vitest';

import type { NetworkProxyConfig } from './service';
import { buildProxyUrl, isDraftConfigured, parsePort, toDraft, toUpdate } from './utils';

const saved: NetworkProxyConfig = {
  credentialConfigured: true,
  credentialUpdatedAt: '2026-12-14T04:56:00.000Z',
  enabled: true,
  host: '23.149.36.133',
  noProxy: 'localhost,127.0.0.1',
  port: 1080,
  protocol: 'socks5h',
  updatedAt: '2026-12-14T04:56:00.000Z',
  updatedBy: 'admin@tellhow.com',
};

describe('toDraft', () => {
  it('never seeds the credential inputs from the saved config', () => {
    const draft = toDraft(saved);

    expect(draft.credentialEditing).toBe(false);
    expect(draft.password).toBe('');
    expect(draft.username).toBe('');
  });

  it('keeps a port editable and falls back to the default bypass list', () => {
    const draft = toDraft({ ...saved, noProxy: '', port: 0 });

    expect(draft.port).toBe('');
    expect(draft.noProxy).toBe('localhost,127.0.0.1');
  });
});

describe('parsePort', () => {
  it('accepts a port in range only', () => {
    expect(parsePort('1080')).toBe(1080);
    expect(parsePort(' 1 ')).toBe(1);
    expect(parsePort('65535')).toBe(65_535);
    expect(parsePort('0')).toBeUndefined();
    expect(parsePort('65536')).toBeUndefined();
    expect(parsePort('10.5')).toBeUndefined();
    expect(parsePort('')).toBeUndefined();
    expect(parsePort('abc')).toBeUndefined();
  });
});

describe('buildProxyUrl', () => {
  it('masks the saved credential instead of printing it', () => {
    const url = buildProxyUrl(toDraft(saved), saved.credentialConfigured);

    expect(url).toBe('socks5h://***:***@23.149.36.133:1080');
    expect(url).not.toContain('password');
  });

  it('omits the userinfo part without a credential', () => {
    expect(buildProxyUrl(toDraft(saved), false)).toBe('socks5h://23.149.36.133:1080');
  });

  it('has nothing to show until host and port are valid', () => {
    expect(buildProxyUrl({ ...toDraft(saved), host: ' ' }, true)).toBeUndefined();
    expect(buildProxyUrl({ ...toDraft(saved), port: '0' }, true)).toBeUndefined();
  });
});

describe('isDraftConfigured', () => {
  it('only needs a host and a port', () => {
    const draft = toDraft({ ...saved, enabled: false, host: '', port: 0 });

    expect(isDraftConfigured(draft)).toBe(false);
    expect(isDraftConfigured({ ...draft, host: 'proxy.example.com' })).toBe(false);
    expect(isDraftConfigured({ ...draft, host: 'proxy.example.com', port: '1080' })).toBe(true);
  });
});

describe('toUpdate', () => {
  it('rejects an incomplete address', () => {
    expect(toUpdate({ ...toDraft(saved), port: '' }).issue).toBe('address');
  });

  it('rejects a username without a password', () => {
    expect(toUpdate({ ...toDraft(saved), username: 'yufeng' }).issue).toBe('credential');
  });

  it('trims the text fields and sends no credential when none was typed', () => {
    const result = toUpdate({ ...toDraft(saved), host: '  proxy.example.com ', noProxy: ' a,b ' });

    expect(result.update).toEqual({
      enabled: true,
      host: 'proxy.example.com',
      noProxy: 'a,b',
      password: undefined,
      port: 1080,
      protocol: 'socks5h',
      username: undefined,
    });
  });

  it('sends both halves of a new credential', () => {
    const result = toUpdate({ ...toDraft(saved), password: 's3cret', username: ' yufeng ' });

    expect(result.update?.username).toBe('yufeng');
    expect(result.update?.password).toBe('s3cret');
  });
});
