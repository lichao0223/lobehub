import { describe, expect, it } from 'vitest';

import { getChannelKind, getChannelVersion } from './channelKind';

describe('getChannelKind', () => {
  it('matches a bare client name', () => {
    expect(getChannelKind('cli')).toBe('cli');
    expect(getChannelKind('desktop')).toBe('desktop');
  });

  it('matches a suffixed client variant on its prefix', () => {
    expect(getChannelKind('desktop-dev')).toBe('desktop');
    expect(getChannelKind('cli-nightly')).toBe('cli');
  });

  it('treats a missing or unknown label as no kind', () => {
    expect(getChannelKind(null)).toBeUndefined();
    expect(getChannelKind(undefined)).toBeUndefined();
    expect(getChannelKind('')).toBeUndefined();
    expect(getChannelKind('browser')).toBeUndefined();
  });
});

describe('getChannelVersion', () => {
  const versions = { appVersion: '1.4.2', cliVersion: '0.9.0' };

  it('reads the version the client reports about itself', () => {
    expect(getChannelVersion('desktop', versions)).toBe('1.4.2');
    expect(getChannelVersion('cli', versions)).toBe('0.9.0');
  });

  it('does not borrow the other client version', () => {
    expect(getChannelVersion('desktop', { cliVersion: '0.9.0' })).toBeUndefined();
    expect(getChannelVersion('cli', { appVersion: '1.4.2' })).toBeUndefined();
  });

  it('returns nothing without a kind or a version', () => {
    expect(getChannelVersion(undefined, versions)).toBeUndefined();
    expect(getChannelVersion('cli', {})).toBeUndefined();
    expect(getChannelVersion('cli', { cliVersion: '' })).toBeUndefined();
  });
});
