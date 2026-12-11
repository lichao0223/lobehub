import { LocalSystemApiName } from '@lobechat/builtin-tool-local-system';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { localSystemRuntime } from '../localSystem';

const mocks = vi.hoisted(() => ({
  checkout: vi.fn(),
  deviceToken: vi.fn(),
  execute: vi.fn(),
}));

vi.mock('@/server/services/deviceGateway/authorizedToolCall', () => ({
  executeAuthorizedDeviceToolCall: (_serverDB: unknown, ...args: unknown[]) =>
    mocks.execute(...args),
}));
vi.mock('@/server/services/tfs/deviceCheckout', () => ({
  initializeTfsDeviceCheckout: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/server/services/scm/github/deviceCheckout', () => ({
  initializeGitHubDeviceCheckout: mocks.checkout,
}));
vi.mock('@/server/services/scm/github/deviceCredential', () => ({
  resolveGitHubPatDeviceToken: mocks.deviceToken,
}));

const buildRuntime = () =>
  localSystemRuntime.factory({
    activeDeviceId: 'device-1',
    operationId: 'op-1',
    serverDB: {} as never,
    toolManifestMap: {},
    topicId: 'topic-1',
    userId: 'user-1',
    workingDirectory: '/home/me/repo',
  }) as Record<string, (args: unknown) => Promise<{ content: string; success: boolean }>>;

const sentEnv = (call = 0) =>
  JSON.parse(mocks.execute.mock.calls[call][1].arguments).env as Record<string, string>;

describe('localSystem runtime — GitHub credential release', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue({ content: 'ok', success: true });
  });

  it('carries the token the one-time checkout released, without the per-command lookup', async () => {
    mocks.checkout.mockImplementation(
      async ({ onCredential }: { onCredential?: (t: string) => void }) => {
        onCredential?.('ghp_from_checkout');
        return { handled: true, report: 'GitHub checkout: GitHub repository checkout ready.' };
      },
    );

    const result = await buildRuntime()[LocalSystemApiName.runCommand]({ command: 'git push' });

    expect(sentEnv().GITHUB_TOKEN).toBe('ghp_from_checkout');
    expect(sentEnv().GIT_CONFIG_VALUE_1).toContain('$GITHUB_TOKEN');
    expect(mocks.deviceToken).not.toHaveBeenCalled();
    // The checkout report rides on the first device result.
    expect(result.content).toContain('GitHub checkout: GitHub repository checkout ready.');
  });

  it('leaves the token off a run whose checkout released none', async () => {
    mocks.checkout.mockResolvedValue({ handled: true, report: 'GitHub checkout: refused.' });

    const result = await buildRuntime()[LocalSystemApiName.runCommand]({ command: 'git push' });

    expect(sentEnv().GITHUB_TOKEN).toBeUndefined();
    expect(mocks.deviceToken).not.toHaveBeenCalled();
    expect(result.content).toContain('GitHub checkout: refused.');
  });

  it('keeps the per-command lookup for a run with no GitHub source at all', async () => {
    mocks.checkout.mockResolvedValue({ handled: false });
    mocks.deviceToken.mockResolvedValue('ghp_fallback');

    await buildRuntime()[LocalSystemApiName.runCommand]({
      command: 'git clone https://github.com/a/b',
    });

    expect(mocks.deviceToken).toHaveBeenCalledTimes(1);
    expect(sentEnv().GITHUB_TOKEN).toBe('ghp_fallback');
  });

  it('resolves the checkout once per run and reports it once', async () => {
    mocks.checkout.mockResolvedValue({ handled: false, report: 'GitHub checkout: report.' });

    const proxy = buildRuntime();
    const first = await proxy[LocalSystemApiName.runCommand]({ command: 'ls' });
    const second = await proxy[LocalSystemApiName.runCommand]({ command: 'ls' });

    expect(mocks.checkout).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(first.content).toContain('GitHub checkout: report.');
    expect(second.content).toBe('ok');
  });
});
