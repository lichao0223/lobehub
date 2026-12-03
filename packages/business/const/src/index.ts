import { BRANDING_PROVIDER } from './branding';

export * from './branding';
export * from './llm';
export * from './oidc';
export * from './url';

export const ENABLE_BUSINESS_FEATURES = false;

/**
 * CUST-019 — 登录页只面向管理员（邮箱 + 密码），不提供自助注册 / 找回密码。
 *
 * true 时隐藏注册入口、找回密码入口与「设置密码」入口，把 `/signup` 与
 * `/reset-password` 直接重定向回 `/signin`，并让 better-auth
 * `emailAndPassword.disableSignUp` 强制关闭（`POST /api/auth/sign-up/email` 被拒）。
 * 邮箱 + 密码登录本身不受影响；普通用户走 SSO ticket（CUST-007）。
 */
export const ADMIN_ONLY_SIGNIN = true;

/**
 * CUST-011-C — 厂商默认开关：除企业内置厂商（Tellhow AI）外全部默认关闭。
 *
 * 「默认关闭」不是「禁止」：服务端默认值只是新用户看到的初始状态，
 * `AiInfraRepos.getAiProviderList()` 的合并语义是
 * 「用户 `ai_provider.enabled` **或** 服务端 `aiProvider[id].enabled`」，
 * 所以用户自己打开某个厂商后照常可用；自定义厂商（`source: 'custom'`）
 * 来自用户行，不经过这份默认值，完全不受影响。
 *
 * 生效位置：`apps/server/src/globalConfig/index.ts` 的
 * `getAiProviderSpecificConfig()` 把内置厂商的 `enabled` 显式写成
 * `provider === COMPANY_PROVIDER_ID`。管理员关闭 Tellhow 时由
 * `withCompanyProviderCatalog()` 再覆盖成 `false`，与这里的默认值无关。
 *
 * 它不参与服务端模型解析：`initModelRuntimeFromDB()` 只读用户 / 厂商行与
 * 控制台凭据，不读这份默认值，所以标题、记忆、验收等后台任务不受影响
 * （`apps/server/src/modules/ModelRuntime/providerDefaults.test.ts` 用真实
 * 初始化路径锁住这一点）。
 *
 * 与 `ENABLE_BUSINESS_FEATURES` 无关：后者语义不变（业务特性 / 网关 / 协作），
 * 本开关只决定「用户没选过时哪些厂商是开着的」。注意：开启本开关后，
 * 内置厂商的 `ENABLED_*` 环境变量不再把该厂商在用户侧默认打开（凭据仍然
 * 生效，用户在设置里打开即可用）；需要另一个默认开启的厂商时，在
 * `getAiProviderSpecificConfig()` 里显式放行，而不是改 `ENABLE_BUSINESS_FEATURES`。
 */
export const DEFAULT_ONLY_COMPANY_PROVIDER_ENABLED = true;

/**
 * CUST-019 — 关闭账号 onboarding 向导（fork 策略）。
 *
 * 御风Hub 不提供账号引导：新账号（邮箱注册 / SSO ticket 首登）与未完成
 * onboarding 的老账号都应直接落到 callbackUrl 或首页，不再进入 `/onboarding`。
 *
 * 生效位置只有两处，上游合并时看这两个接点即可：
 * - `src/utils/onboardingRedirect.ts` `buildOnboardingRedirectUrl()`：不再拼
 *   `/onboarding?callbackUrl=…`，直接返回安全化后的目标（仍走
 *   `isSafeRedirectPath` 防开放重定向）。
 * - `src/layout/GlobalProvider/useUserStateRedirect.ts`
 *   `getOnboardingRedirectUrl()`：直接返回 `undefined`（不跳转）。
 *
 * 另外 `/onboarding` 路由保留注册但直接 `<Navigate replace to="/" />`。
 * `onboardingSelectors.needsOnboarding` 与 `src/features/Onboarding/**` 原样保留，
 * 便于后续跟上游合并。
 */
export const SKIP_ACCOUNT_ONBOARDING = true;

/**
 * Whether Settings → Tools (per-user search provider / crawler ordering) is
 * exposed. The server still honors preferences already saved; this only
 * controls the entry. Distributions can turn it off while the feature is not
 * ready for their users.
 */
export const ENABLE_TOOL_CHANNEL_SETTINGS = true;

/**
 * Master switch for the (now removed) conversational agent-onboarding flow.
 *
 * Soft-disabled: kept in the codebase but permanently off. No client code
 * reads this anymore now that the agent-onboarding flow has been deleted.
 */
export const AGENT_ONBOARDING_ENABLED = false;

/**
 * Prefix on every issued API key.
 *
 * Users see and paste this string, so on a white-label distribution it is the
 * most directly visible piece of vendor branding there is — it travels in
 * support tickets, `.env` files and screenshots long after the UI has been
 * rebranded.
 *
 * It is also load-bearing: `validateApiKeyFormat` is what the OpenAPI auth
 * middleware uses to tell an API key from an OIDC JWT, so generation and
 * validation must read the SAME constant or every key stops authenticating.
 *
 * Changing it does NOT migrate keys already in the database — those stop
 * matching the format check and are rejected as malformed. A distribution that
 * has issued keys should accept both spellings for a period instead.
 */
export const API_KEY_PREFIX = 'sk-lh-';

export const OFFICIAL_PROVIDER_DISABLE_ERROR = 'The official provider cannot be disabled.';

export const isOfficialProvider = (id: string) =>
  ENABLE_BUSINESS_FEATURES && id === BRANDING_PROVIDER;
