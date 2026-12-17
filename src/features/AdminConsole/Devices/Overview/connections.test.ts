import { describe, expect, it } from 'vitest';

import { getIdleConnectionKind, toConnectionViews } from './connections';

const connectedAt = new Date('2026-11-01T10:00:00Z');

const viewsOf = (device: Parameters<typeof toConnectionViews>[0]) => toConnectionViews(device);

describe('toConnectionViews', () => {
  it('maps each channel to its kind, version and connection time', () => {
    const views = viewsOf({
      appVersion: '1.4.2',
      channels: [
        { channel: 'desktop', connectedAt },
        { channel: 'cli', connectedAt },
      ],
      cliVersion: '0.9.0',
      online: 'online',
    });

    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({
      channel: 'desktop',
      kind: 'desktop',
      live: true,
      version: '1.4.2',
    });
    expect(views[0].connectedAt).toEqual(connectedAt);
    expect(views[1]).toMatchObject({ channel: 'cli', kind: 'cli', version: '0.9.0' });
  });

  it('keeps a suffixed desktop variant on its base kind', () => {
    const views = viewsOf({
      appVersion: '1.5.0',
      channels: [{ channel: 'desktop-dev', connectedAt }],
      online: 'online',
    });

    expect(views[0]).toMatchObject({ kind: 'desktop', version: '1.5.0' });
  });

  it('keeps a legacy channel label as null so the caller renders "unknown client"', () => {
    const views = viewsOf({
      appVersion: '1.4.2',
      channels: [{ channel: null, connectedAt }],
      cliVersion: '0.9.0',
      online: 'online',
    });

    expect(views).toEqual([
      {
        channel: null,
        connectedAt,
        kind: undefined,
        key: `${connectedAt.getTime()}-0`,
        live: true,
        version: undefined,
      },
    ]);
  });

  it('renders nothing for an offline or unreachable device', () => {
    expect(viewsOf({ channels: [], online: 'offline' })).toEqual([]);
    // A narrower projection that carries no `channels` at all must not throw.
    expect(viewsOf({ online: 'unknown' } as never)).toEqual([]);
  });

  it('does not claim a live row while presence says otherwise', () => {
    const views = viewsOf({ channels: [{ channel: 'cli', connectedAt }], online: 'offline' });

    expect(views[0].live).toBe(false);
  });

  it('gives two connections on the same instant distinct keys', () => {
    const views = viewsOf({
      channels: [
        { channel: 'desktop', connectedAt },
        { channel: 'cli', connectedAt },
      ],
      online: 'online',
    });

    expect(views[0].key).not.toBe(views[1].key);
  });

  it('leaves the version out when the device never reported one', () => {
    const views = viewsOf({ channels: [{ channel: 'cli', connectedAt }], online: 'online' });

    expect(views[0].version).toBeUndefined();
  });
});

describe('getIdleConnectionKind', () => {
  it('says "checking" only while presence is unknown', () => {
    expect(getIdleConnectionKind('unknown')).toBe('checking');
    expect(getIdleConnectionKind('offline')).toBe('offline');
    expect(getIdleConnectionKind('online')).toBe('offline');
  });
});
