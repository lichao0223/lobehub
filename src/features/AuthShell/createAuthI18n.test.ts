import { describe, expect, it } from 'vitest';

import { createAuthI18n } from './createAuthI18n';

describe('createAuthI18n', () => {
  it.each([
    [
      'en-US',
      'This email belongs to a recently deleted account and can be used again in about 4 days. To sign up now, use a different email.',
    ],
    ['zh-CN', '该邮箱属于刚注销的账号，约 4 天后才能再次使用。如需现在注册，请换一个邮箱。'],
  ])('loads the deleted-account retry copy for %s', async (locale, expected) => {
    const { init, instance } = createAuthI18n(locale);

    await init({ initAsync: false });
    await instance.loadNamespaces('authError');

    expect(
      instance.t('codes.DELETED_ACCOUNT_EMAIL_WITH_RETRY_AFTER_DAYS', {
        count: 4,
        ns: 'authError',
      }),
    ).toBe(expected);
  });

  // Regression: the SSO callback redirects banned accounts to
  // `/auth-error?error=SSO_USER_DISABLED`; without this key the page falls back to
  // "an unknown error occurred" and the disabled state is indistinguishable from a bug.
  it.each([
    ['en-US', 'This account has been disabled. Please contact your administrator.'],
    ['zh-CN', '该账号已被禁用，请联系管理员'],
  ])('loads the disabled-account copy for %s', async (locale, expected) => {
    const { init, instance } = createAuthI18n(locale);

    await init({ initAsync: false });
    await instance.loadNamespaces('authError');

    expect(
      instance.t('codes.SSO_USER_DISABLED', { defaultValue: 'MISSING', ns: 'authError' }),
    ).toBe(expected);
  });

  // Regression: with ssoAutoProvision off the callback redirects a staff ID that
  // has no account to `/auth-error?error=SSO_SIGNUP_DISABLED`; without these keys
  // the page falls back to "unknown error" instead of telling the user why.
  it.each([
    [
      'en-US',
      'No account exists for this staff ID and SSO self-provisioning is turned off. Please contact your administrator.',
    ],
    ['zh-CN', '该工号尚未开通账号，且管理员已关闭 SSO 自动开通，请联系管理员'],
  ])('loads the sign-up disabled copy for %s', async (locale, expected) => {
    const { init, instance } = createAuthI18n(locale);

    await init({ initAsync: false });
    await instance.loadNamespaces('authError');

    expect(
      instance.t('codes.SSO_SIGNUP_DISABLED', { defaultValue: 'MISSING', ns: 'authError' }),
    ).toBe(expected);
  });
});
