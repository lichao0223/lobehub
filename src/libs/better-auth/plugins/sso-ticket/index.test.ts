import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getSsoTicketConfig } from './config';
import {
  resolveSsoUser,
  runSsoTicketCallback,
  type SsoAccountLookup,
  type SsoTicketEndpointContext,
  type SsoTicketInternalAdapter,
  type SsoTicketRuntime,
  type SsoUserRecord,
} from './index';
import { SsoTicketError, type SsoTicketProfile } from './types';

/**
 * mock 掉真正的同步实现：它的默认路径会连数据库、连对端网关，登录回调的单测不该
 * 拉起这些；这里只需要断言「被调用 / 没被等待 / 失败被吞掉」。
 */
const { triggerExternalAssistantSync } = vi.hoisted(() => ({
  triggerExternalAssistantSync: vi.fn(async () => {}),
}));

vi.mock('@/server/services/externalAssistant/trigger', () => ({ triggerExternalAssistantSync }));

beforeEach(() => {
  triggerExternalAssistantSync.mockReset();
  triggerExternalAssistantSync.mockImplementation(async () => {});
});

class RedirectSignal extends Error {
  readonly url: string;

  constructor(url: string) {
    super(url);
    this.url = url;
  }
}

const config = getSsoTicketConfig({
  AUTH_SSO_TICKET_CLIENT_ID: 'lobehub',
  AUTH_SSO_TICKET_CLIENT_SECRET: 'secret',
  AUTH_SSO_TICKET_ENABLED: '1',
  AUTH_SSO_TICKET_EXCHANGE_URL: 'https://sso.example.com/exchange',
  AUTH_SSO_TICKET_LOGIN_DOMAIN: 'DEV',
});

const profile: SsoTicketProfile = {
  loginDomain: 'DEV',
  realName: '张三',
  roleCodes: ['developer'],
  userCode: 'A123456',
  userId: 'dev-user-001',
};

const existingUser: SsoUserRecord = {
  fullName: '张三',
  id: 'user-1',
  username: 'A123456',
};

function createAdapter() {
  return {
    createSession: vi.fn(async () => ({ token: 'session-token' })),
    createUser: vi.fn(async (data: Record<string, unknown>): Promise<SsoUserRecord> => ({
      id: 'user-1',
      ...data,
    })),
    findOAuthUser: vi.fn(async (): Promise<SsoAccountLookup | null> => null),
    linkAccount: vi.fn(async () => ({})),
    updateUser: vi.fn(
      async (id: string, data: Record<string, unknown>): Promise<SsoUserRecord> => ({
        id,
        ...data,
      }),
    ),
  };
}

function createContext(
  adapter: ReturnType<typeof createAdapter>,
  query: { redirect?: string; ticket?: string; token?: string },
): {
  ctx: SsoTicketEndpointContext;
  redirect: ReturnType<typeof vi.fn>;
  logger: { error: ReturnType<typeof vi.fn> };
} {
  const redirect = vi.fn((url: string) => {
    throw new RedirectSignal(url);
  });
  const logger = { error: vi.fn() };

  return {
    ctx: {
      context: {
        internalAdapter: adapter as unknown as SsoTicketInternalAdapter,
        logger,
      },
      query,
      redirect,
    },
    logger,
    redirect,
  };
}

function createRuntime(overrides: Partial<SsoTicketRuntime> = {}): SsoTicketRuntime {
  return {
    config,
    exchange: vi.fn(async () => profile),
    requestTicket: vi.fn(async () => 'ST-from-token'),
    setSessionCookie: vi.fn(async () => {}),
    ...overrides,
  };
}

async function runToRedirect(ctx: SsoTicketEndpointContext, runtime: SsoTicketRuntime) {
  try {
    await runSsoTicketCallback(ctx, runtime);
  } catch (error) {
    if (error instanceof RedirectSignal) return error.url;

    throw error;
  }

  throw new Error('expected runSsoTicketCallback to redirect');
}

describe('runSsoTicketCallback', () => {
  it('creates a session and redirects to the default page on success', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const runtime = createRuntime();
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, runtime);

    expect(url).toBe('/');
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
    expect(runtime.setSessionCookie).toHaveBeenCalledWith(ctx, {
      session: { token: 'session-token' },
      user: existingUser,
    });
    expect(adapter.createUser).not.toHaveBeenCalled();
  });

  it('never leaks the ticket into the redirect URL', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { ticket: 'ST-SECRET-1234' });

    const url = await runToRedirect(ctx, createRuntime());

    expect(url).not.toContain('ST-SECRET');
  });

  it('redirects to an error page when the ticket is missing', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime();
    const { ctx } = createContext(adapter, {});

    const url = await runToRedirect(ctx, runtime);

    expect(url).toBe('/auth-error?error=SSO_TICKET_MISSING');
    expect(runtime.setSessionCookie).not.toHaveBeenCalled();
    expect(adapter.createSession).not.toHaveBeenCalled();
  });

  it('exchanges a ticket created from the token when the platform passes no ticket', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const runtime = createRuntime();
    const { ctx } = createContext(adapter, { token: 'platform-token' });

    const url = await runToRedirect(ctx, runtime);

    expect(url).toBe('/');
    expect(runtime.requestTicket).toHaveBeenCalledWith('platform-token', config);
    expect(runtime.exchange).toHaveBeenCalledWith('ST-from-token', config);
  });

  it('prefers a ticket over a token when both are present', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const runtime = createRuntime();
    const { ctx } = createContext(adapter, { ticket: 'ST-direct', token: 'platform-token' });

    await runToRedirect(ctx, runtime);

    expect(runtime.requestTicket).not.toHaveBeenCalled();
    expect(runtime.exchange).toHaveBeenCalledWith('ST-direct', config);
  });

  it('maps a rejected token to SSO_TOKEN_INVALID', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime({
      requestTicket: vi.fn(async () => {
        throw new SsoTicketError('SSO_TOKEN_INVALID');
      }),
    });
    const { ctx } = createContext(adapter, { token: 'platform-token' });

    expect(await runToRedirect(ctx, runtime)).toBe('/auth-error?error=SSO_TOKEN_INVALID');
    expect(runtime.exchange).not.toHaveBeenCalled();
  });

  it('never leaks the token into the redirect URL', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { token: 'TOKEN-SECRET-1234' });

    const url = await runToRedirect(ctx, createRuntime());

    expect(url).not.toContain('TOKEN-SECRET');
  });

  it.each([
    ['SSO_TICKET_INVALID', '/auth-error?error=SSO_TICKET_INVALID'],
    ['SSO_CLIENT_MISMATCH', '/auth-error?error=SSO_CLIENT_MISMATCH'],
    ['SSO_TICKET_USERINFO_INVALID', '/auth-error?error=SSO_TICKET_USERINFO_INVALID'],
  ] as const)('redirects with %s when exchange fails', async (code, expected) => {
    const adapter = createAdapter();
    const runtime = createRuntime({
      exchange: vi.fn(async () => {
        throw new SsoTicketError(code);
      }),
    });
    const { ctx } = createContext(adapter, { ticket: 'ST-1' });

    expect(await runToRedirect(ctx, runtime)).toBe(expected);
    expect(adapter.createSession).not.toHaveBeenCalled();
  });

  it('maps unexpected errors to SSO_EXCHANGE_UNAVAILABLE', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime({
      exchange: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const { ctx } = createContext(adapter, { ticket: 'ST-1' });

    expect(await runToRedirect(ctx, runtime)).toBe('/auth-error?error=SSO_EXCHANGE_UNAVAILABLE');
  });

  it('logs client auth failures without leaking the ticket', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime({
      exchange: vi.fn(async () => {
        throw new SsoTicketError('SSO_CLIENT_AUTH_INVALID');
      }),
    });
    const { ctx, logger } = createContext(adapter, { ticket: 'ST-SECRET-1234' });

    await runToRedirect(ctx, runtime);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = String(logger.error.mock.calls[0][0]);
    expect(logged).not.toContain('ST-SECRET');
  });

  it('refuses an off-site redirect target', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { redirect: 'https://evil.com', ticket: 'ST-1' });

    expect(await runToRedirect(ctx, createRuntime())).toBe('/');
  });

  it('honours a safe in-site redirect target', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { redirect: '/chat/1', ticket: 'ST-1' });

    expect(await runToRedirect(ctx, createRuntime())).toBe('/chat/1');
  });
});

describe('resolveSsoUser', () => {
  it('creates a user and the tellhow-sso account on first login', async () => {
    const adapter = createAdapter();

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      profile,
      config,
    );

    expect(user.id).toBe('user-1');
    expect(adapter.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'a123456@tellhow.com',
        emailVerified: true,
        fullName: '张三',
        username: 'A123456',
      }),
    );
    expect(adapter.linkAccount).toHaveBeenCalledWith({
      accountId: 'dev-user-001',
      providerId: 'tellhow-sso',
      userId: 'user-1',
    });
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
  });

  it('binds an existing email user instead of creating a duplicate', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: null, user: existingUser });

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      profile,
      config,
    );

    expect(user.id).toBe('user-1');
    expect(adapter.createUser).not.toHaveBeenCalled();
    expect(adapter.linkAccount).toHaveBeenCalledWith({
      accountId: 'dev-user-001',
      providerId: 'tellhow-sso',
      userId: 'user-1',
    });
  });

  it('keeps the same user when the employee code changes', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      { ...profile, realName: '张三（新）', userCode: 'B0001' },
      config,
    );

    expect(user.id).toBe('user-1');
    expect(adapter.createUser).not.toHaveBeenCalled();
    expect(adapter.updateUser).toHaveBeenCalledWith('user-1', {
      fullName: '张三（新）',
      username: 'B0001',
    });
  });

  it('does not update unchanged profile fields', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });

    await resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config);

    expect(adapter.updateUser).not.toHaveBeenCalled();
  });

  it('rejects disabled users without creating a session', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({
      linkedAccount: {},
      user: { ...existingUser, banned: true },
    });

    await expect(
      resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config),
    ).rejects.toMatchObject({ code: 'SSO_USER_DISABLED' });

    expect(adapter.createSession).not.toHaveBeenCalled();
  });

  // A timed ban written by the admin console must stop rejecting the account once it
  // expires: better-auth's admin plugin only auto-unbans on its own session creation,
  // and the SSO plugin creates the session itself.
  it('lets a timed ban that already expired sign in and clears the ban flags', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({
      linkedAccount: {},
      user: {
        ...existingUser,
        banExpires: new Date(Date.now() - 60_000).toISOString(),
        banned: true,
      },
    });

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      profile,
      config,
    );

    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
    expect(adapter.updateUser).toHaveBeenCalledWith('user-1', {
      banExpires: null,
      banReason: null,
      banned: false,
    });
    expect(user.banned).toBe(false);
  });

  it('still rejects a timed ban that has not expired yet', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({
      linkedAccount: {},
      user: {
        ...existingUser,
        banExpires: new Date(Date.now() + 60_000).toISOString(),
        banned: true,
      },
    });

    await expect(
      resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config),
    ).rejects.toMatchObject({ code: 'SSO_USER_DISABLED' });

    expect(adapter.createSession).not.toHaveBeenCalled();
    expect(adapter.updateUser).not.toHaveBeenCalled();
  });

  it('treats an unparseable ban expiry as a permanent ban', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({
      linkedAccount: {},
      user: { ...existingUser, banExpires: 'not-a-date', banned: true },
    });

    await expect(
      resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config),
    ).rejects.toMatchObject({ code: 'SSO_USER_DISABLED' });
  });

  it('recovers when a concurrent first login already created the account', async () => {
    const adapter = createAdapter();
    adapter.createUser.mockRejectedValueOnce(new Error('unique constraint'));
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      profile,
      config,
    );

    expect(user.id).toBe('user-1');
    expect(adapter.linkAccount).not.toHaveBeenCalled();
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
  });

  it('rethrows when the retry still cannot find the user', async () => {
    const adapter = createAdapter();
    adapter.createUser.mockRejectedValueOnce(new Error('unique constraint'));

    await expect(
      resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config),
    ).rejects.toThrow('unique constraint');
  });
});

describe('ssoAutoProvision gate', () => {
  it('refuses a first SSO login when auto-provisioning is off', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime({ isSignUpAllowed: async () => false });
    const { ctx, logger } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, runtime);

    expect(url).toBe('/auth-error?error=SSO_SIGNUP_DISABLED');
    expect(adapter.createUser).not.toHaveBeenCalled();
    expect(adapter.linkAccount).not.toHaveBeenCalled();
    expect(adapter.createSession).not.toHaveBeenCalled();
    expect(runtime.setSessionCookie).not.toHaveBeenCalled();
    // A deliberate business refusal, not an infrastructure failure.
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('throws SSO_SIGNUP_DISABLED from resolveSsoUser without creating a user', async () => {
    const adapter = createAdapter();

    await expect(
      resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config, () => false),
    ).rejects.toMatchObject({ code: 'SSO_SIGNUP_DISABLED' });

    expect(adapter.createUser).not.toHaveBeenCalled();
    expect(adapter.linkAccount).not.toHaveBeenCalled();
    expect(adapter.createSession).not.toHaveBeenCalled();
  });

  it('still signs in an existing enabled account when auto-provisioning is off', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const isSignUpAllowed = vi.fn(async () => false);
    const runtime = createRuntime({ isSignUpAllowed });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, runtime);

    expect(url).toBe('/');
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
    expect(runtime.setSessionCookie).toHaveBeenCalledWith(ctx, {
      session: { token: 'session-token' },
      user: existingUser,
    });
    expect(adapter.createUser).not.toHaveBeenCalled();
    // The gate is only consulted on the "no account" branch.
    expect(isSignUpAllowed).not.toHaveBeenCalled();
  });

  it('still rejects a banned existing account as SSO_USER_DISABLED when auto-provisioning is off', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({
      linkedAccount: {},
      user: { ...existingUser, banned: true },
    });
    const runtime = createRuntime({ isSignUpAllowed: async () => false });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    expect(await runToRedirect(ctx, runtime)).toBe('/auth-error?error=SSO_USER_DISABLED');
    expect(adapter.createSession).not.toHaveBeenCalled();
    expect(runtime.setSessionCookie).not.toHaveBeenCalled();
  });

  it('creates the account on first login when auto-provisioning is on', async () => {
    const adapter = createAdapter();
    const runtime = createRuntime({ isSignUpAllowed: async () => true });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    expect(await runToRedirect(ctx, runtime)).toBe('/');
    expect(adapter.createUser).toHaveBeenCalledTimes(1);
    expect(adapter.linkAccount).toHaveBeenCalledWith({
      accountId: 'dev-user-001',
      providerId: 'tellhow-sso',
      userId: 'user-1',
    });
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
  });

  it.each([
    [
      'throws',
      async () => {
        throw new Error('gate read failed');
      },
    ],
    ['returns a non-false value', async () => undefined as unknown as boolean],
    ['returns true', async () => true],
  ])('fails open when the predicate %s', async (_name, isSignUpAllowed) => {
    const adapter = createAdapter();
    const runtime = createRuntime({ isSignUpAllowed });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    expect(await runToRedirect(ctx, runtime)).toBe('/');
    expect(adapter.createUser).toHaveBeenCalledTimes(1);
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
  });
});

describe('better-auth 1.7 compatibility', () => {
  it('falls back to findUserByEmail when findOAuthUser is gone', async () => {
    const adapter = createAdapter();
    delete (adapter as unknown as Record<string, unknown>).findOAuthUser;
    const findUserByEmail = vi.fn(async () => ({
      accounts: [{ accountId: 'dev-user-001', providerId: 'tellhow-sso' }],
      user: existingUser,
    }));
    (adapter as unknown as Record<string, unknown>).findUserByEmail = findUserByEmail;

    const { user } = await resolveSsoUser(
      adapter as unknown as SsoTicketInternalAdapter,
      profile,
      config,
    );

    expect(user.id).toBe('user-1');
    expect(findUserByEmail).toHaveBeenCalledWith('a123456@tellhow.com', { includeAccounts: true });
    expect(adapter.linkAccount).not.toHaveBeenCalled();
    expect(adapter.createSession).toHaveBeenCalledWith('user-1');
  });

  it('links the account when the fallback finds a user without a matching binding', async () => {
    const adapter = createAdapter();
    delete (adapter as unknown as Record<string, unknown>).findOAuthUser;
    (adapter as unknown as Record<string, unknown>).findUserByEmail = vi.fn(async () => ({
      accounts: [],
      user: existingUser,
    }));

    await resolveSsoUser(adapter as unknown as SsoTicketInternalAdapter, profile, config);

    expect(adapter.linkAccount).toHaveBeenCalledWith({
      accountId: 'dev-user-001',
      providerId: 'tellhow-sso',
      userId: 'user-1',
    });
  });

  it('logs the underlying error when an unexpected error escapes the callback', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockImplementation(async () => {
      throw new TypeError('findOAuthUser is not a function');
    });
    const { ctx, logger } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, createRuntime());

    expect(url).toBe('/auth-error?error=SSO_EXCHANGE_UNAVAILABLE');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('SSO_EXCHANGE_UNAVAILABLE'),
      expect.any(TypeError),
    );
  });
});

/**
 * CUST-029: 登录成功后异步触发御风数字助理同步。
 *
 * 触发点只在回调里加了一行 `void triggerExternalAssistantSync(...).catch(...)`，
 * 所以这里断言的是三件事：确实被调用了（带对端 userId 与本地 userId）、**没有 await**
 * （同步挂住时登录照样跳转）、失败被 catch 成日志而不影响登录结果。
 */
describe('runSsoTicketCallback — external assistant sync (CUST-029)', () => {
  it('starts the sync with the platform user id and the local user id', async () => {
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    await runToRedirect(ctx, createRuntime());

    // 默认实现在没配 TELLHOW_GATEWAY_URL 时静默跳过，因此断言「被调用」用 spy 更稳。
    expect(triggerExternalAssistantSync).toHaveBeenCalledWith({
      externalUserId: 'dev-user-001',
      userId: 'user-1',
    });
  });

  it('does not wait for the sync: a hanging sync still lets the login redirect', async () => {
    triggerExternalAssistantSync.mockImplementation(() => new Promise<void>(() => {}));
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, createRuntime());

    expect(url).toBe('/');
    expect(triggerExternalAssistantSync).toHaveBeenCalledTimes(1);
  });

  it('logs a failed sync instead of failing the login', async () => {
    triggerExternalAssistantSync.mockRejectedValueOnce(new Error('gateway exploded'));
    const adapter = createAdapter();
    adapter.findOAuthUser.mockResolvedValue({ linkedAccount: {}, user: existingUser });
    const { ctx, logger } = createContext(adapter, { ticket: 'ST-1234' });

    const url = await runToRedirect(ctx, createRuntime());
    // 让 .catch 回调先跑完。
    await Promise.resolve();

    expect(url).toBe('/');
    expect(logger.error).toHaveBeenCalledWith(
      '[sso-ticket] external sync failed',
      expect.any(Error),
    );
  });

  it('does not start a sync when the callback itself failed', async () => {
    const adapter = createAdapter();
    const { ctx } = createContext(adapter, {});

    const url = await runToRedirect(ctx, createRuntime());

    expect(url).toBe('/auth-error?error=SSO_TICKET_MISSING');
    expect(triggerExternalAssistantSync).not.toHaveBeenCalled();
  });
});
