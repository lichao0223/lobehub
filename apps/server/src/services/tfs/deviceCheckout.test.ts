import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initializeTfsDeviceCheckout } from './deviceCheckout';

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  personal: vi.fn(),
  resolvable: vi.fn(),
  workspace: vi.fn(),
  execute: vi.fn(),
}));
vi.mock('@/database/models/device', () => ({
  DeviceModel: class {
    findPersonalByDeviceId = mocks.personal;
    findResolvableByDeviceId = mocks.resolvable;
    findWorkspaceDeviceById = mocks.workspace;
  },
}));
vi.mock('@/server/services/sandbox/session', () => ({ resolveSandboxInitialization: mocks.init }));
vi.mock('@/server/services/deviceGateway/authorizedToolCall', () => ({
  executeAuthorizedDeviceToolCall: mocks.execute,
}));

const params = {
  cwd: '/work/project',
  db: {} as never,
  deviceId: 'own-device',
  topicId: 'topic',
  userId: 'caller',
};
const init = {
  sources: [{ url: 'https://dev.example.com/Collection/P/_git/R', ref: 'main' }],
  cloneCredential: {
    tfs: { authType: 'ntlm', username: 'DOMAIN\\caller', secret: 'test-only-secret' },
    urlPrefix: 'https://dev.example.com/Collection/',
  },
};

describe('personal TFS device initialization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.init.mockResolvedValue(init);
    mocks.personal.mockResolvedValue({ deviceId: 'own-device' });
    mocks.resolvable.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue(undefined);
    mocks.execute.mockResolvedValue({
      success: true,
      content: 'ready',
      state: { env: 'never forward' },
    });
  });

  it('initializes the caller personal device and exposes only sanitized command output', async () => {
    const onCredential = vi.fn();
    mocks.execute.mockResolvedValue({
      success: true,
      content: `failure ${init.cloneCredential.tfs.secret}`,
      state: { env: 'private' },
    });
    expect(await initializeTfsDeviceCheckout({ ...params, onCredential })).toBe(
      'TFS checkout: failure [redacted]',
    );
    const args = JSON.parse(mocks.execute.mock.calls[0][2].arguments);
    expect(args.command).not.toContain(init.cloneCredential.tfs.secret);
    expect(args.env.GIT_CONFIG_COUNT).toBeDefined();
    expect(args.cwd).toBe('/work/project');
    expect(onCredential).toHaveBeenCalledWith([
      ['credential.helper', ''],
      [
        `credential.${init.cloneCredential.urlPrefix}.helper`,
        expect.stringContaining(init.cloneCredential.tfs.secret),
      ],
      [`http.${init.cloneCredential.urlPrefix}.followRedirects`, 'false'],
    ]);
  });

  it('does not release Git credentials when checkout fails', async () => {
    const onCredential = vi.fn();
    mocks.execute.mockResolvedValue({ success: false, content: 'failed' });

    await initializeTfsDeviceCheckout({ ...params, onCredential });

    expect(onCredential).not.toHaveBeenCalled();
  });

  it('initializes a machine an administrator shared into the workspace', async () => {
    const onCredential = vi.fn();
    // Not the caller's personal row: a workspace machine in the shared pool.
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'shared-device',
      shareOrigin: 'admin',
      visibility: 'public',
      workspaceId: 'ws',
    });

    const report = await initializeTfsDeviceCheckout({
      ...params,
      deviceId: 'shared-device',
      deviceWorkspaceId: 'ws',
      onCredential,
    });

    expect(report).toBe('TFS checkout: ready');
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    // The checkout has to address the workspace's gateway pool, or the machine
    // has no connection under the personal principal.
    expect(mocks.execute.mock.calls[0][1].workspaceId).toBe('ws');
    expect(onCredential).toHaveBeenCalledTimes(1);
  });

  it('initializes a machine a member shared into the workspace pool', async () => {
    const onCredential = vi.fn();
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'member-device',
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws',
    });

    const report = await initializeTfsDeviceCheckout({
      ...params,
      deviceId: 'member-device',
      deviceWorkspaceId: 'ws',
      onCredential,
    });

    expect(report).toBe('TFS checkout: ready');
    expect(onCredential).toHaveBeenCalledTimes(1);
  });

  it('initializes a private enrollment, which only its enroller can address', async () => {
    const onCredential = vi.fn();
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'member-device',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'ws',
    });

    const report = await initializeTfsDeviceCheckout({
      ...params,
      deviceId: 'member-device',
      deviceWorkspaceId: 'ws',
      onCredential,
    });

    expect(report).toBe('TFS checkout: ready');
    expect(onCredential).toHaveBeenCalledTimes(1);
  });

  it('never sends personal credentials to a device no row resolves for', async () => {
    mocks.personal.mockResolvedValue(undefined);

    expect(await initializeTfsDeviceCheckout(params)).toContain(
      'personal credentials may only be sent',
    );
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('reports unavailable authorization and does not fall back to ambient device credentials', async () => {
    mocks.init.mockResolvedValue({ ...init, authorizationError: 'unavailable' });
    expect(await initializeTfsDeviceCheckout(params)).toContain('reconnect');
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('leaves non-TFS conversations alone', async () => {
    mocks.init.mockResolvedValue(undefined);
    expect(await initializeTfsDeviceCheckout(params)).toBeUndefined();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('explains a skipped checkout and the missing push credentials when no cwd is bound', async () => {
    // Regression: the run had no working directory at all (agent follow with no
    // folder), the checkout was never called, and `git push` failed later with
    // no explanation. The early return has to name the missing folder AND the
    // consequence, because this string is the only place the agent learns it.
    const report = await initializeTfsDeviceCheckout({ ...params, cwd: undefined });

    expect(report).toContain('no working folder');
    expect(report).toContain('no TFS push credentials were injected');
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('does not expose exceptions containing the credential-bearing device request', async () => {
    mocks.execute.mockRejectedValue(new Error(JSON.stringify(init)));
    const report = await initializeTfsDeviceCheckout(params);
    expect(report).toContain('checkout failed');
    expect(report).not.toContain(init.cloneCredential.tfs.secret);
  });
});
