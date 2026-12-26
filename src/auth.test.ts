import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authEnv: { AUTH_COOKIE_PREFIX: undefined as string | undefined },
  defineConfig: vi.fn((config: unknown) => config),
  isSsoAutoProvisionEnabled: vi.fn(async () => true),
  serverDB: { __fakeDb: true },
  ssoTicket: vi.fn((_options?: { isSignUpAllowed?: () => Promise<boolean> }) => ({
    id: 'sso-ticket',
  })),
}));

vi.mock('@/envs/auth', () => ({
  authEnv: mocks.authEnv,
}));

vi.mock('@lobechat/database', () => ({
  serverDB: mocks.serverDB,
}));

vi.mock('@/business/server/adminConsole/featureGates', () => ({
  isSsoAutoProvisionEnabled: mocks.isSsoAutoProvisionEnabled,
}));

vi.mock('@/libs/better-auth/define-config', () => ({
  defineConfig: mocks.defineConfig,
}));

vi.mock('@/libs/better-auth/plugins/sso-ticket', () => ({
  ssoTicket: mocks.ssoTicket,
}));

vi.unmock('@/auth');

describe('auth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mocks.authEnv.AUTH_COOKIE_PREFIX = undefined;
  });

  it('keeps Better Auth default cookie prefix when no override is configured', async () => {
    await import('./auth');

    expect(mocks.defineConfig).toHaveBeenCalledWith({ plugins: [{ id: 'sso-ticket' }] });
  });

  it('uses the configured Better Auth cookie prefix', async () => {
    mocks.authEnv.AUTH_COOKIE_PREFIX = 'lobehub-oss';

    await import('./auth');

    expect(mocks.defineConfig).toHaveBeenCalledWith({
      cookiePrefix: 'lobehub-oss',
      plugins: [{ id: 'sso-ticket' }],
    });
  });

  it('injects the ssoAutoProvision gate into the SSO ticket plugin', async () => {
    await import('./auth');

    const options = mocks.ssoTicket.mock.calls[0]?.[0];
    expect(options?.isSignUpAllowed).toEqual(expect.any(Function));

    await expect(options!.isSignUpAllowed!()).resolves.toBe(true);
    expect(mocks.isSsoAutoProvisionEnabled).toHaveBeenCalledWith(mocks.serverDB);
  });
});
