/**
 * CUST-007: Better Auth 插件，暴露 `GET /api/auth/sso-ticket/callback`。
 *
 * 设计要点（合并上游时的接点）：
 * - 端点路径拼上 Better Auth 默认 basePath `/api/auth`，正好是设计文档要求的 callback 地址
 * - 会话通过 `internalAdapter.createSession` + 官方 `setSessionCookie` 建立，不自造 cookie
 * - 未启用时返回空插件，默认部署行为零变化
 */
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { type BetterAuthPlugin } from 'better-auth/types';
import { z } from 'zod';

import { triggerExternalAssistantSync } from '@/server/services/externalAssistant/trigger';

import { describeSsoTicketMisconfiguration, getSsoTicketConfig } from './config';
import { exchangeTicket } from './exchange';
import { resolveSafeRedirect } from './redirect';
import { requestTicket } from './requestTicket';
import {
  type SsoTicketConfig,
  SsoTicketError,
  type SsoTicketErrorCode,
  type SsoTicketProfile,
} from './types';
import {
  buildSsoAccountInput,
  buildSsoUserInput,
  generateSsoEmail,
  type SsoAccountInput,
  type SsoUserInput,
} from './userMapping';

const callbackQuerySchema = z.object({
  redirect: z.string().optional(),
  ticket: z.string().optional(),
  /** 部分平台不生成 ticket，直接把当前用户 token 放进 callback。 */
  token: z.string().optional(),
});

export interface SsoUserRecord {
  banExpires?: Date | string | null;
  banned?: boolean | null;
  fullName?: string | null;
  id: string;
  username?: string | null;
}

export interface SsoAccountLookup {
  linkedAccount: unknown | null;
  user: SsoUserRecord;
}

export interface SsoAccountRow {
  accountId?: string;
  providerId?: string;
}

/** better-auth 1.7 起 `findUserByEmail` 返回 `{ user, accounts }`；1.6 直接返回用户。 */
export interface SsoUserLookup {
  accounts?: SsoAccountRow[];
  user?: SsoUserRecord;
}

/** 只声明本插件用到的 internalAdapter 方法，避免绑定 better-auth 内部类型细节。 */
export interface SsoTicketInternalAdapter {
  createSession: (userId: string) => Promise<unknown>;
  createUser: (user: SsoUserInput) => Promise<SsoUserRecord>;
  findAccounts?: (userId: string) => Promise<SsoAccountRow[]>;
  /**
   * better-auth <= 1.6.x 才有；1.7.16 起已从 internalAdapter 移除
   * （`@lobehub/lobehub` 在 #22217 升级到 1.7.16 后 SSO 回调即因此抛出
   * `TypeError: findOAuthUser is not a function`）。
   */
  findOAuthUser?: (
    email: string,
    accountId: string,
    providerId: string,
  ) => Promise<SsoAccountLookup | null>;
  findUserByEmail?: (
    email: string,
    options?: { includeAccounts?: boolean },
  ) => Promise<SsoUserLookup | null>;
  linkAccount: (account: SsoAccountInput) => Promise<unknown>;
  updateUser: (userId: string, data: Record<string, unknown>) => Promise<SsoUserRecord>;
}

export interface SsoTicketEndpointContext {
  context: {
    internalAdapter: SsoTicketInternalAdapter;
    logger: { error: (...args: unknown[]) => void };
  };
  query: { redirect?: string; ticket?: string; token?: string };
  /** better-auth 的 ctx.redirect 会抛出 Response，这里按同样语义使用。 */
  redirect: (url: string) => unknown;
}

export interface SsoTicketRuntime {
  config: SsoTicketConfig;
  exchange: (ticket: string, config: SsoTicketConfig) => Promise<SsoTicketProfile>;
  /** ssoAutoProvision gate; synchronous values are accepted for the pure unit tests. */
  isSignUpAllowed?: () => boolean | Promise<boolean>;
  requestTicket: (token: string, config: SsoTicketConfig) => Promise<string>;
  setSessionCookie: (
    ctx: unknown,
    payload: { session: unknown; user: SsoUserRecord },
  ) => Promise<void>;
}

async function syncProfile(
  internal: SsoTicketInternalAdapter,
  user: SsoUserRecord,
  profile: SsoTicketProfile,
): Promise<SsoUserRecord> {
  const patch: Record<string, unknown> = {};

  if (profile.userCode && user.username !== profile.userCode) patch.username = profile.userCode;
  if (profile.realName && user.fullName !== profile.realName) patch.fullName = profile.realName;

  if (Object.keys(patch).length === 0) return user;

  return internal.updateUser(user.id, patch);
}

/**
 * 按 providerId + accountId 找已绑定用户；工号变更时再按邮箱兜底。
 *
 * better-auth 1.7 移除了 `internalAdapter.findOAuthUser`，这里优先用它（1.6.x），
 * 缺失时用等价的公开查询实现同样语义：邮箱取用户 → 取该用户的账号列表 → 比对绑定。
 */
async function findExistingSsoUser(
  internal: SsoTicketInternalAdapter,
  email: string,
  accountId: string,
  providerId: string,
): Promise<SsoAccountLookup | null> {
  if (typeof internal.findOAuthUser === 'function') {
    return internal.findOAuthUser(email, accountId, providerId);
  }

  const result = await internal.findUserByEmail?.(email, { includeAccounts: true });
  if (!result) return null;

  const user = result.user ?? (result as unknown as SsoUserRecord);
  const accounts = result.accounts ?? (await internal.findAccounts?.(user.id)) ?? [];
  const linkedAccount =
    accounts.find((item) => item.providerId === providerId && item.accountId === accountId) ?? null;

  return { linkedAccount, user };
}

/**
 * 封禁是否仍然有效。
 *
 * 管理台可以设「封禁 N 天」（写入 `banExpires`）。better-auth 的 admin 插件只在它自己
 * 建会话时检查过期并自动解禁；SSO 插件自己 `createSession`，不复制这段判断的话，
 * 带期限的封禁到期后会永久拒绝登录。
 */
function isBanActive(user: SsoUserRecord, now = Date.now()): boolean {
  if (!user.banned) return false;
  if (!user.banExpires) return true;

  const expiresAt = new Date(user.banExpires).getTime();
  // 解析失败按「永久封禁」处理：宁可拒绝，也不要把一个坏值当成已解禁。
  return Number.isNaN(expiresAt) || expiresAt > now;
}

/**
 * 查用户 → 建绑定 → 建会话。
 *
 * 查找顺序：先 providerId + userId（账号绑定），再按邮箱兜底。这样工号变更后
 * 仍然进入同一个 LobeHub 用户（设计文档 §7/§8）。
 */
export async function resolveSsoUser(
  internal: SsoTicketInternalAdapter,
  profile: SsoTicketProfile,
  config: SsoTicketConfig,
  isSignUpAllowed: () => boolean | Promise<boolean> = () => true,
): Promise<{ session: unknown; user: SsoUserRecord }> {
  const email = generateSsoEmail(profile.userCode, config.emailDomain);
  const found = await findExistingSsoUser(internal, email, profile.userId, config.providerId);

  let user: SsoUserRecord;

  if (found) {
    user = found.user;
    if (!found.linkedAccount) {
      await internal.linkAccount(buildSsoAccountInput(profile, user.id, config.providerId));
    }
    user = await syncProfile(internal, user, profile);
  } else {
    // ssoAutoProvision: only a first SSO sign-in is gated. Fail open — a throwing
    // gate or any answer other than an explicit `false` lets provisioning proceed.
    let signUpAllowed = true;
    try {
      signUpAllowed = (await isSignUpAllowed()) !== false;
    } catch {
      signUpAllowed = true;
    }

    if (!signUpAllowed) throw new SsoTicketError('SSO_SIGNUP_DISABLED');

    try {
      user = await internal.createUser(buildSsoUserInput(profile, config));
      await internal.linkAccount(buildSsoAccountInput(profile, user.id, config.providerId));
    } catch (error) {
      // 并发首登兜底：另一个请求可能刚创建了同样账号，重查一次而不是直接失败。
      const retry = await findExistingSsoUser(internal, email, profile.userId, config.providerId);
      if (!retry) throw error;

      user = await syncProfile(internal, retry.user, profile);
      if (!retry.linkedAccount) {
        await internal.linkAccount(buildSsoAccountInput(profile, user.id, config.providerId));
      }
    }
  }

  if (isBanActive(user)) throw new SsoTicketError('SSO_USER_DISABLED');

  // 到期的封禁就地解除，与 better-auth admin 插件建会话时的行为一致。不清的话管理台
  // 会一直显示「已禁用」，而账号其实已经能登录了。
  if (user.banned) {
    user = await internal.updateUser(user.id, { banExpires: null, banReason: null, banned: false });
  }

  const session = await internal.createSession(user.id);

  return { session, user };
}

/**
 * callback 主流程。无论成功失败都以重定向结束，ticket 不会出现在跳转地址里。
 */
export async function runSsoTicketCallback(
  ctx: SsoTicketEndpointContext,
  runtime: SsoTicketRuntime,
): Promise<never> {
  const redirectTarget = resolveSafeRedirect(ctx.query.redirect, runtime.config.defaultRedirect);

  let failure: SsoTicketErrorCode | undefined;
  // CUST-029: 登录后要拿 profile 里的外部用户 id 去同步御风数字助理，因此 profile
  // 声明在 try 外——同步发生在 setSessionCookie 之后、try 内，需要读完还能引用。
  let profile: SsoTicketProfile | undefined;

  try {
    let ticket = ctx.query.ticket?.trim();

    if (!ticket) {
      const token = ctx.query.token?.trim();
      if (!token) throw new SsoTicketError('SSO_TICKET_MISSING');

      // 平台直接给 token 的场景：服务端先换 ticket，再走同一条 exchange 链路。
      ticket = await runtime.requestTicket(token, runtime.config);
    }

    profile = await runtime.exchange(ticket, runtime.config);
    const { session, user } = await resolveSsoUser(
      ctx.context.internalAdapter,
      profile,
      runtime.config,
      runtime.isSignUpAllowed,
    );

    await runtime.setSessionCookie(ctx, { session, user });

    // CUST-029: 登录成功后异步全量同步御风数字助理（agents + skills）。刻意不 await：
    // 同步要拉列表和技能 ZIP，再慢也不能挂住登录跳转；失败只记日志，本地镜像保持
    // 原样（对端不可用绝不等于「对端为空」，见 §3.4）。
    void triggerExternalAssistantSync({ externalUserId: profile.userId, userId: user.id }).catch(
      (error) => ctx.context.logger.error('[sso-ticket] external sync failed', error),
    );
  } catch (error) {
    failure = error instanceof SsoTicketError ? error.code : 'SSO_EXCHANGE_UNAVAILABLE';

    if (error instanceof SsoTicketError) {
      if (
        failure === 'SSO_CLIENT_AUTH_INVALID' ||
        failure === 'SSO_EXCHANGE_UNAVAILABLE' ||
        failure === 'SSO_TICKET_CREATE_UNAVAILABLE' ||
        failure === 'SSO_TOKEN_INVALID'
      ) {
        ctx.context.logger.error(`[sso-ticket] callback failed: ${failure}`);
      }
    } else {
      // 未预期异常必须带原始错误：否则线上只剩被抹平的错误码，无法定位真正原因。
      ctx.context.logger.error(`[sso-ticket] callback failed: ${failure}`, error);
    }
  }

  if (failure) throw ctx.redirect(`/auth-error?error=${failure}`);

  throw ctx.redirect(redirectTarget);
}

export interface SsoTicketPluginOptions {
  config?: SsoTicketConfig;
  exchange?: SsoTicketRuntime['exchange'];
  /** ssoAutoProvision gate, injected by `src/auth.ts`; defaults to open. */
  isSignUpAllowed?: () => Promise<boolean>;
  requestTicket?: SsoTicketRuntime['requestTicket'];
  setSessionCookie?: SsoTicketRuntime['setSessionCookie'];
}

export const ssoTicket = (options: SsoTicketPluginOptions = {}): BetterAuthPlugin => {
  const config = options.config ?? getSsoTicketConfig();

  const misconfiguration = describeSsoTicketMisconfiguration(config);
  if (misconfiguration) console.warn(misconfiguration);

  if (!config.enabled) return { id: 'sso-ticket' };

  const runtime: SsoTicketRuntime = {
    config,
    exchange: options.exchange ?? exchangeTicket,
    isSignUpAllowed: options.isSignUpAllowed ?? (() => Promise.resolve(true)),
    requestTicket: options.requestTicket ?? requestTicket,
    setSessionCookie:
      options.setSessionCookie ??
      ((ctx, payload) =>
        setSessionCookie(
          ctx as Parameters<typeof setSessionCookie>[0],
          payload as Parameters<typeof setSessionCookie>[1],
        )),
  };

  return {
    endpoints: {
      ssoTicketCallback: createAuthEndpoint(
        '/sso-ticket/callback',
        { method: 'GET', query: callbackQuerySchema },
        async (ctx) => runSsoTicketCallback(ctx as unknown as SsoTicketEndpointContext, runtime),
      ),
    },
    id: 'sso-ticket',
    rateLimit: [
      {
        max: 10,
        pathMatcher: (path) => path === '/sso-ticket/callback',
        window: 60,
      },
    ],
  };
};
