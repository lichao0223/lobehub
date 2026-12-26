import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryDeviceListMock = vi.fn();
const readDeviceListMock = vi.fn();
const readDeviceSystemInfoMock = vi.fn();
vi.mock('../index', () => ({
  deviceGateway: {
    queryDeviceList: (...args: unknown[]) => queryDeviceListMock(...args),
    readDeviceList: (...args: unknown[]) => readDeviceListMock(...args),
    readDeviceSystemInfo: (...args: unknown[]) => readDeviceSystemInfoMock(...args),
  },
}));

/**
 * Point BOTH the plain list read and the failure-aware one at the same pool.
 *
 * The pre-fix code reads channels through `queryDeviceList` and the fix reads
 * them through `readDeviceList`, so a harness that only stubs one of them
 * fails for the harness's reason instead of the defect's. Wiring both keeps
 * the red run faithful: the pre-fix code sees the same pools the fix sees.
 */
/** The connection each principal pool holds, keyed `personal` / `workspace:<id>`. */
let poolContents: Record<string, string[] | undefined> = {};
const inPools = (pools: Record<string, string[] | undefined>): void => {
  poolContents = pools;
};
const poolKey = (workspaceId?: string) => (workspaceId ? `workspace:${workspaceId}` : 'personal');
/** Both reads answer from the pool store, so a case only declares connections. */
const wirePools = (): void => {
  // ONE device carrying every channel of its pool, which is what the gateway
  // reports: a per-channel entry would make `find(deviceId)` see only the first.
  const deviceIn = (workspaceId?: string) => {
    const channels = channelsIn(workspaceId);
    return channels
      ? [{ channels: channels.map((channel) => ({ channel })), deviceId: 'device-1' }]
      : [];
  };
  queryDeviceListMock.mockImplementation(async (_userId: string, workspaceId?: string) =>
    (channelsIn(workspaceId) ?? []).map((channel) => ({ channel, deviceId: 'device-1' })),
  );
  readDeviceListMock.mockImplementation(async (_userId: string, workspaceId?: string) => ({
    devices: deviceIn(workspaceId),
    ok: true,
  }));
};
const channelsIn = (workspaceId?: string) => poolContents[poolKey(workspaceId)];

/**
 * Wire both reads to the CURRENT pool contents.
 *
 * `mockReset` first, not just `mockImplementation`: a `mockResolvedValueOnce`
 * left unconsumed by a test that returned earlier stays queued on the shared
 * mock and would answer the NEXT test instead. Resetting per test keeps each
 * case reading only the pools it declared.
 */
const resetPools = (): void => {
  poolContents = {};
  queryDeviceListMock.mockReset();
  readDeviceListMock.mockReset();
  readDeviceSystemInfoMock.mockReset();
  wirePools();
};

const resolvePrincipalWorkspaceIdMock = vi.fn();
vi.mock('../devicePrincipal', () => ({
  resolveDevicePrincipalWorkspaceId: (...args: unknown[]) =>
    resolvePrincipalWorkspaceIdMock(...args),
}));

const rememberFeaturesMock = vi.fn(async (_scope: unknown, fetch: () => Promise<unknown>) =>
  fetch(),
);
vi.mock('@/server/services/redis', () => ({
  redisService: { mcpDeviceRelay: { rememberFeatures: rememberFeaturesMock } },
}));

const {
  resolveDeviceClientKind,
  resolveMcpClientKinds,
  resolveMcpDeviceFeatures,
  readDeviceChannels,
} = await import('../deviceChannels');

const serverDB = {} as never;
const personal = { db: serverDB };

describe('resolveDeviceClientKind', () => {
  beforeEach(() => {
    resetPools();
    resolvePrincipalWorkspaceIdMock.mockReset();
    resolvePrincipalWorkspaceIdMock.mockResolvedValue(undefined);
    rememberFeaturesMock.mockClear();
    rememberFeaturesMock.mockImplementation(
      async (_scope: unknown, fetch: () => Promise<unknown>) => fetch(),
    );
  });

  it('reports a device whose only clients are the desktop app as desktop', async () => {
    inPools({ personal: ['desktop', 'desktop-dev'] });
    await expect(resolveDeviceClientKind('user-1', 'device-1')).resolves.toBe('desktop');
  });

  it('reports desktop plus `lh connect` as mixed, since the gateway prefers the CLI', async () => {
    inPools({ 'workspace:ws-1': ['cli', 'desktop'] });
    await expect(resolveDeviceClientKind('user-1', 'device-1', 'ws-1')).resolves.toBe('mixed');
    expect(resolvePrincipalWorkspaceIdMock).not.toHaveBeenCalled();
    expect(readDeviceListMock).toHaveBeenCalledWith('user-1', 'ws-1');
  });

  it('reports a device with only CLI channels as cli-only', async () => {
    inPools({ personal: ['cli', 'cli-dev'] });
    await expect(resolveDeviceClientKind('user-1', 'device-1')).resolves.toBe('cli-only');
  });

  it('reports unknown when the device is absent or the lookup fails', async () => {
    // Connected nowhere. The pools answered; the device is simply not there.
    inPools({});
    await expect(resolveDeviceClientKind('user-1', 'device-1')).resolves.toBe('unknown');

    // The gateway itself did not answer: a fact about us, same `unknown`.
    readDeviceListMock.mockResolvedValueOnce({ ok: false, reason: 'GATEWAY_UNREACHABLE' });
    await expect(resolveDeviceClientKind('user-1', 'device-1')).resolves.toBe('unknown');

    readDeviceListMock.mockRejectedValueOnce(new Error('gateway down'));
    await expect(resolveDeviceClientKind('user-1', 'device-1')).resolves.toBe('unknown');
  });
});

describe('resolveMcpClientKinds', () => {
  beforeEach(() => {
    resetPools();
    resolvePrincipalWorkspaceIdMock.mockReset();
    resolvePrincipalWorkspaceIdMock.mockResolvedValue(undefined);
    rememberFeaturesMock.mockClear();
    rememberFeaturesMock.mockImplementation(
      async (_scope: unknown, fetch: () => Promise<unknown>) => fetch(),
    );
  });

  it('pins the call to the desktop app whenever it is connected, without asking the CLI', async () => {
    inPools({ personal: ['cli', 'desktop'] });
    await expect(resolveMcpClientKinds('user-1', 'device-1')).resolves.toEqual(['desktop']);
    expect(readDeviceSystemInfoMock).not.toHaveBeenCalled();
    // An unobserved device keeps the desktop routing this call always had.
    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, 'unknown'),
    ).resolves.toEqual(['desktop']);
    expect(readDeviceSystemInfoMock).not.toHaveBeenCalled();
  });

  it('routes to lh connect when that CLI says it runs MCP calls', async () => {
    inPools({ 'workspace:ws-1': ['cli'] });
    readDeviceSystemInfoMock.mockResolvedValueOnce({
      ok: true,
      systemInfo: { supportedToolCallTypes: ['tool', 'mcp'] },
    });

    await expect(resolveMcpClientKinds('user-1', 'device-1', 'ws-1')).resolves.toEqual(['cli']);
    expect(readDeviceSystemInfoMock).toHaveBeenCalledWith('user-1', 'device-1', 'ws-1', {
      clientKinds: ['cli'],
    });
  });

  it('refuses a CLI that predates MCP support, or that did not answer', async () => {
    readDeviceSystemInfoMock.mockResolvedValueOnce({
      ok: true,
      systemInfo: { supportedTools: [] },
    });
    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, 'cli-only'),
    ).resolves.toBeUndefined();

    readDeviceSystemInfoMock.mockResolvedValueOnce({ ok: false, reason: 'TIMEOUT' });
    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, 'cli-only'),
    ).resolves.toBeUndefined();
  });

  /**
   * @example A personal-scope run reaches a machine shared into the caller's
   * workspace: its `lh connect` (MCP-capable) must serve the call.
   *
   * ROOT CAUSE (T-360): the channel read asked the PERSONAL pool, where such a
   * machine has no connection at all (its `deviceId` is derived per principal),
   * so the device read as `unknown`, and `unknown` dispatched to `['desktop']` —
   * a client that machine does not run. The gateway accepted the call and
   * delivered it to nothing, so the failure was silent.
   */
  it('resolves the real principal of a shared CLI-only device on a personal run', async () => {
    resolvePrincipalWorkspaceIdMock.mockResolvedValue('ws-shared');
    // The workspace pool holds the device; the personal one never can, because
    // a machine shared into a workspace gets a `deviceId` per principal.
    inPools({ 'workspace:ws-shared': ['cli'] });
    readDeviceSystemInfoMock.mockResolvedValueOnce({
      ok: true,
      systemInfo: { supportedToolCallTypes: ['tool', 'mcp'] },
    });

    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, undefined, personal),
    ).resolves.toEqual(['cli']);

    expect(resolvePrincipalWorkspaceIdMock).toHaveBeenCalledWith({
      db: serverDB,
      deviceId: 'device-1',
      userId: 'user-1',
    });
    expect(readDeviceListMock).toHaveBeenCalledWith('user-1', 'ws-shared');
    // The system-info read must use the same principal, or it answers nothing
    // and the device reads as an old CLI that cannot run MCP.
    expect(readDeviceSystemInfoMock).toHaveBeenCalledWith('user-1', 'device-1', 'ws-shared', {
      clientKinds: ['cli'],
    });
  });

  /**
   * @example The device is genuinely not connected anywhere: only now may the
   * call fall back to the desktop routing it always had.
   */
  it('keeps the desktop fallback when no pool has the device', async () => {
    inPools({});

    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, undefined, personal),
    ).resolves.toEqual(['desktop']);
    expect(readDeviceSystemInfoMock).not.toHaveBeenCalled();
  });

  /**
   * @example The enrollment read itself failed: we cannot name the pool, so
   * "absent from the personal pool" is no evidence and the fallback stays.
   */
  it('keeps the desktop fallback when the principal cannot be resolved', async () => {
    resolvePrincipalWorkspaceIdMock.mockRejectedValue(new Error('db down'));

    await expect(
      resolveMcpClientKinds('user-1', 'device-1', undefined, undefined, personal),
    ).resolves.toEqual(['desktop']);
    // A miss in a pool we could not rule in is `unreadable`, never `absent`: the
    // device is not reported as missing, and the CLI is never asked about it.
    expect(readDeviceSystemInfoMock).not.toHaveBeenCalled();
  });
});

describe('readDeviceChannels', () => {
  beforeEach(() => {
    resetPools();
    resolvePrincipalWorkspaceIdMock.mockReset();
    resolvePrincipalWorkspaceIdMock.mockResolvedValue(undefined);
    rememberFeaturesMock.mockClear();
    rememberFeaturesMock.mockImplementation(
      async (_scope: unknown, fetch: () => Promise<unknown>) => fetch(),
    );
  });

  /**
   * @example The distinction the whole file turns on: a device that is simply
   * not connected, versus a pool we failed to read.
   */
  it('separates a device that is absent from a pool that could not be read', async () => {
    // Naming the principal worked, and the pool really has no such device.
    await expect(
      readDeviceChannels({ db: serverDB, deviceId: 'device-1', userId: 'user-1' }),
    ).resolves.toMatchObject({
      outcome: 'absent',
      pool: { resolved: true, workspaceId: undefined },
    });

    // The gateway answered an error: a fact about us, not about the device.
    readDeviceListMock.mockResolvedValueOnce({ ok: false, reason: 'GATEWAY_UNREACHABLE' });
    await expect(
      readDeviceChannels({ db: serverDB, deviceId: 'device-1', userId: 'user-1' }),
    ).resolves.toMatchObject({ outcome: 'unreadable', reason: 'GATEWAY_UNREACHABLE' });

    // The enrollment could not be read: the personal miss proves nothing,
    // because a shared machine is never in that pool.
    inPools({});
    resolvePrincipalWorkspaceIdMock.mockRejectedValue(new Error('db down'));
    await expect(
      readDeviceChannels({ db: serverDB, deviceId: 'device-1', userId: 'user-1' }),
    ).resolves.toMatchObject({
      outcome: 'unreadable',
      reason: 'DEVICE_PRINCIPAL_UNRESOLVED',
    });
  });
});

describe('resolveMcpDeviceFeatures', () => {
  beforeEach(() => {
    resetPools();
    resolvePrincipalWorkspaceIdMock.mockReset();
    resolvePrincipalWorkspaceIdMock.mockResolvedValue(undefined);
    rememberFeaturesMock.mockClear();
    rememberFeaturesMock.mockImplementation(
      async (_scope: unknown, fetch: () => Promise<unknown>) => fetch(),
    );
  });

  it('reads the MCP features of the client that runs the calls, in its pool', async () => {
    readDeviceSystemInfoMock.mockResolvedValueOnce({
      ok: true,
      systemInfo: { supportedMcpFeatures: ['apps'], supportedToolCallTypes: ['tool', 'mcp'] },
    });
    const target = { clientKinds: ['cli' as const], deviceId: 'device-1', workspaceId: 'ws-1' };

    await expect(resolveMcpDeviceFeatures('user-1', target)).resolves.toEqual(['apps']);
    expect(readDeviceSystemInfoMock).toHaveBeenCalledWith('user-1', 'device-1', 'ws-1', {
      clientKinds: ['cli'],
    });
    expect(rememberFeaturesMock).toHaveBeenCalledWith(
      { clientKinds: ['cli'], deviceId: 'device-1', userId: 'user-1', workspaceId: 'ws-1' },
      expect.any(Function),
    );
  });

  it('reports none for an older client, and nothing for one that does not answer', async () => {
    const target = { clientKinds: ['desktop' as const], deviceId: 'device-1' };
    readDeviceSystemInfoMock.mockResolvedValueOnce({ ok: true, systemInfo: {} });
    await expect(resolveMcpDeviceFeatures('user-1', target)).resolves.toEqual([]);

    readDeviceSystemInfoMock.mockResolvedValueOnce({ ok: false, reason: 'TIMEOUT' });
    await expect(resolveMcpDeviceFeatures('user-1', target)).resolves.toBeUndefined();
  });

  /**
   * @example Same hole as `resolveMcpClientKinds`: a personal-scope target
   * carries no `workspaceId`, so the read (and its cache key) missed a shared
   * machine and reported "no MCP Apps".
   */
  it('reads a shared device features through its real principal on a personal run', async () => {
    resolvePrincipalWorkspaceIdMock.mockResolvedValue('ws-shared');
    readDeviceSystemInfoMock.mockResolvedValueOnce({
      ok: true,
      systemInfo: { supportedMcpFeatures: ['apps'] },
    });
    const target = { clientKinds: ['cli' as const], deviceId: 'device-1' };

    await expect(resolveMcpDeviceFeatures('user-1', target, personal)).resolves.toEqual(['apps']);
    expect(readDeviceSystemInfoMock).toHaveBeenCalledWith('user-1', 'device-1', 'ws-shared', {
      clientKinds: ['cli'],
    });
    expect(rememberFeaturesMock).toHaveBeenCalledWith(
      { clientKinds: ['cli'], deviceId: 'device-1', userId: 'user-1', workspaceId: 'ws-shared' },
      expect.any(Function),
    );
  });
});
