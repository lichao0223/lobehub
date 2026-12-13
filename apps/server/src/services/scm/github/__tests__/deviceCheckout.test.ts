import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initializeGitHubDeviceCheckout } from '../deviceCheckout';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  init: vi.fn(),
  personal: vi.fn(),
  resolvable: vi.fn(),
  token: vi.fn(),
  workspace: vi.fn(),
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
vi.mock('../pat', () => ({ resolveGitHubPatToken: mocks.token }));

const token = 'ghp_devicetoken0123456789abcdefghij';
const params = {
  cwd: '/work/dsmgformer',
  db: {} as never,
  deviceId: 'device-1',
  topicId: 'topic-1',
  userId: 'caller',
};
const init = {
  environmentId: 'env-1',
  name: 'DSMGFormer',
  sources: [{ ref: 'main', url: 'https://github.com/bluegitter/DSMGFormer.git' }],
};

/** The `arguments` the checkout sends to the device. */
const sentArgs = () => JSON.parse(mocks.execute.mock.calls[0][2].arguments);

/** The base64-encoded node script the device runs. */
const sentScript = () => {
  const base64 = /Buffer\.from\('([A-Za-z0-9+/=]+)','base64'\)/.exec(sentArgs().command)?.[1];
  return Buffer.from(base64!, 'base64').toString();
};

describe('initializeGitHubDeviceCheckout', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.init.mockResolvedValue(init);
    mocks.personal.mockResolvedValue({ deviceId: 'device-1' });
    mocks.resolvable.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue(undefined);
    mocks.token.mockResolvedValue(token);
    mocks.execute.mockResolvedValue({
      content: 'GitHub repository checkout ready.',
      success: true,
    });
  });

  it('leaves a run with no GitHub source to the per-command lookup', async () => {
    mocks.init.mockResolvedValue({
      ...init,
      sources: [{ url: 'https://dev.example.com/Collection/P/_git/R' }],
    });

    await expect(initializeGitHubDeviceCheckout(params)).resolves.toEqual({ handled: false });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('clones once with a temporary credential helper, then releases the token', async () => {
    const onCredential = vi.fn();

    const result = await initializeGitHubDeviceCheckout({ ...params, onCredential });

    expect(result).toEqual({
      handled: true,
      report: 'GitHub checkout: GitHub repository checkout ready.',
    });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(onCredential).toHaveBeenCalledWith(token);
    expect(sentArgs().cwd).toBe('/work/dsmgformer');
  });

  it('keeps the token out of the command and out of every git config entry', async () => {
    await initializeGitHubDeviceCheckout(params);

    const args = sentArgs();
    const script = sentScript();

    // One secret, in one place: the environment variable the helper reads.
    expect(Object.entries(args.env).filter(([, value]) => String(value).includes(token))).toEqual([
      ['GITHUB_TOKEN', token],
    ]);
    expect(args.env.GIT_CONFIG_VALUE_1).toContain('$GITHUB_TOKEN');
    expect(args.env.GIT_CONFIG_VALUE_1).not.toContain(token);
    // The command itself (and the script inside it) never carries the secret.
    expect(args.command).not.toContain(token);
    expect(script).not.toContain(token);
    // The clone runs without the device's global or system git config, so
    // nothing can be written to `~/.gitconfig`, and hooks are off.
    expect(script).toContain('GIT_CONFIG_GLOBAL: os.devNull');
    expect(script).toContain('GIT_CONFIG_NOSYSTEM');
    expect(script).toContain('core.hooksPath');
    expect(script).toContain('GitHub repository checkout ready');
  });

  it('uses the workspace gateway pool for a machine an administrator shared', async () => {
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'shared-device',
      shareOrigin: 'admin',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await initializeGitHubDeviceCheckout({
      ...params,
      deviceId: 'shared-device',
      deviceWorkspaceId: 'ws-1',
    });

    expect(mocks.execute.mock.calls[0][1].workspaceId).toBe('ws-1');
  });

  it('checks a machine a member shared into the workspace pool out on the workspace pool', async () => {
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'member-device',
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(
      initializeGitHubDeviceCheckout({
        ...params,
        deviceId: 'member-device',
        deviceWorkspaceId: 'ws-1',
      }),
    ).resolves.toMatchObject({ handled: true });
    expect(mocks.token).toHaveBeenCalled();
    expect(mocks.execute.mock.calls[0][1].workspaceId).toBe('ws-1');
  });

  it('refuses a private enrollment before resolving any credential', async () => {
    mocks.personal.mockResolvedValue(undefined);
    mocks.workspace.mockResolvedValue({
      deviceId: 'private-device',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'ws-1',
    });

    const result = await initializeGitHubDeviceCheckout({
      ...params,
      deviceId: 'private-device',
      deviceWorkspaceId: 'ws-1',
    });

    expect(result.handled).toBe(true);
    expect(result.report).toContain('personal credentials may only be sent');
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('explains that no folder is bound instead of cloning nowhere', async () => {
    const result = await initializeGitHubDeviceCheckout({ ...params, cwd: undefined });

    expect(result.handled).toBe(true);
    expect(result.report).toContain('no working folder');
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('asks for a personal access token when the caller has none', async () => {
    mocks.token.mockResolvedValue(null);

    const result = await initializeGitHubDeviceCheckout(params);

    expect(result.handled).toBe(true);
    expect(result.report).toContain('Settings > Integrations');
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('does not release the token when the checkout fails', async () => {
    const onCredential = vi.fn();
    mocks.execute.mockResolvedValue({ content: 'fatal: could not read password', success: false });

    const result = await initializeGitHubDeviceCheckout({ ...params, onCredential });

    expect(result.handled).toBe(true);
    expect(result.report).toContain('could not read password');
    expect(onCredential).not.toHaveBeenCalled();
  });

  it('redacts the token if the device echoes it', async () => {
    mocks.execute.mockResolvedValue({ content: `env ${token}`, success: true });

    const result = await initializeGitHubDeviceCheckout(params);

    expect(result.report).not.toContain(token);
    expect(result.report).toContain('[redacted]');
  });

  it('never fails the command when the checkout cannot run', async () => {
    mocks.execute.mockRejectedValue(new Error(JSON.stringify({ env: { GITHUB_TOKEN: token } })));

    const result = await initializeGitHubDeviceCheckout(params);

    expect(result.handled).toBe(true);
    expect(result.report).toContain('GitHub checkout failed');
    expect(result.report).not.toContain(token);
  });
});
