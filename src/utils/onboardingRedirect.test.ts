import type * as BusinessConst from '@lobechat/business-const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildOnboardingRedirectUrl,
  clearStaleOnboardingCallbackUrl,
  consumeOnboardingCallbackUrl,
  isSafeRedirectPath,
  peekOnboardingCallbackUrl,
  resolvePostOnboardingTargetUrl,
  stashOnboardingCallbackUrl,
  toAbsoluteAuthCallbackUrl,
} from './onboardingRedirect';

beforeEach(() => {
  sessionStorage.clear();
});

describe('isSafeRedirectPath', () => {
  it('should accept same-site relative paths', () => {
    expect(isSafeRedirectPath('/')).toBe(true);
    expect(isSafeRedirectPath('/agent/abc?message=hi')).toBe(true);
  });

  it('should reject absolute and protocol-relative URLs', () => {
    expect(isSafeRedirectPath('https://evil.com')).toBe(false);
    expect(isSafeRedirectPath('//evil.com')).toBe(false);
    expect(isSafeRedirectPath('javascript:alert(1)')).toBe(false);
  });

  it('should reject backslash paths that browsers normalize to protocol-relative URLs', () => {
    expect(isSafeRedirectPath('/\\evil.com')).toBe(false);
    expect(isSafeRedirectPath('/\\/evil.com')).toBe(false);
    expect(isSafeRedirectPath('/foo\\bar')).toBe(false);
  });
});

describe('toAbsoluteAuthCallbackUrl', () => {
  const authOrigin = 'https://auth.example.com';

  it('should bind safe relative paths to the current auth origin', () => {
    expect(toAbsoluteAuthCallbackUrl('/', authOrigin)).toBe(`${authOrigin}/`);
    expect(toAbsoluteAuthCallbackUrl('/workspace?tab=members', authOrigin)).toBe(
      `${authOrigin}/workspace?tab=members`,
    );
  });

  it.each([
    'https://app.example.com/workspace',
    'com.lobehub.app:///auth/callback',
    '//evil.com/callback',
    '/\\evil.com',
  ])('should preserve non-relative callback %s', (callbackUrl) => {
    expect(toAbsoluteAuthCallbackUrl(callbackUrl, authOrigin)).toBe(callbackUrl);
  });
});

describe('buildOnboardingRedirectUrl', () => {
  it('should return the home page for default or missing callbackUrl', () => {
    expect(buildOnboardingRedirectUrl()).toBe('/');
    expect(buildOnboardingRedirectUrl(null)).toBe('/');
    expect(buildOnboardingRedirectUrl('/')).toBe('/');
  });

  it('should return the explicit target without threading onboarding', () => {
    expect(buildOnboardingRedirectUrl('/agent/abc?message=hi')).toBe('/agent/abc?message=hi');
    expect(buildOnboardingRedirectUrl('/settings?tab=profile')).toBe('/settings?tab=profile');
  });

  it('should never use /onboarding as a redirect target', () => {
    // CUST-019 regression: the account onboarding wizard is switched off, so
    // neither a bare `/onboarding` nor a nested one may come back as a target.
    expect(buildOnboardingRedirectUrl('/onboarding')).toBe('/');
    expect(buildOnboardingRedirectUrl('/onboarding/agent')).toBe('/');
    expect(buildOnboardingRedirectUrl('/onboarding?step=2')).toBe('/');
  });

  it('should send Lobot sign-ups straight back to the authorization', () => {
    const desktop = '/oidc/auth?client_id=lobot-desktop&response_type=code&state=s';
    expect(buildOnboardingRedirectUrl(desktop)).toBe(desktop);
    expect(buildOnboardingRedirectUrl(`${window.location.origin}${desktop}`)).toBe(desktop);
    const mobile = '/oidc/auth?client_id=lobot-mobile&state=s';
    expect(buildOnboardingRedirectUrl(mobile)).toBe(mobile);
  });

  it('should keep other OIDC callbacks and still drop unsafe external targets', () => {
    expect(buildOnboardingRedirectUrl('/oidc/auth?client_id=lobehub-desktop')).toBe(
      '/oidc/auth?client_id=lobehub-desktop',
    );
    expect(buildOnboardingRedirectUrl('https://evil.com/oidc/auth?client_id=lobot-desktop')).toBe(
      '/',
    );
  });

  it('should drop unsafe external targets', () => {
    expect(buildOnboardingRedirectUrl('https://evil.com')).toBe('/');
    expect(buildOnboardingRedirectUrl('//evil.com')).toBe('/');
    expect(buildOnboardingRedirectUrl('/\\evil.com')).toBe('/');
    expect(buildOnboardingRedirectUrl('javascript:alert(1)')).toBe('/');
  });

  it('should normalize same-origin absolute URLs to relative paths', () => {
    const origin = window.location.origin;
    expect(buildOnboardingRedirectUrl(`${origin}/settings?tab=profile`)).toBe(
      '/settings?tab=profile',
    );
    expect(buildOnboardingRedirectUrl(`${origin}/`)).toBe('/');
    expect(buildOnboardingRedirectUrl(`${origin}/onboarding/agent`)).toBe('/');
  });

  it('should keep the upstream onboarding threading when the switch is off', async () => {
    vi.resetModules();
    vi.doMock('@lobechat/business-const', async (importOriginal) => ({
      ...(await importOriginal<typeof BusinessConst>()),
      SKIP_ACCOUNT_ONBOARDING: false,
    }));

    const { buildOnboardingRedirectUrl: build } = await import('./onboardingRedirect');

    expect(build()).toBe('/onboarding');
    expect(build('/agent/abc?message=hi')).toBe(
      '/onboarding?callbackUrl=%2Fagent%2Fabc%3Fmessage%3Dhi',
    );

    vi.doUnmock('@lobechat/business-const');
    vi.resetModules();
  });
});

describe('stash/peek/consumeOnboardingCallbackUrl', () => {
  it('should stash the callbackUrl from a location search string', () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fagent%2Fabc%3Fmessage%3Dhi');

    expect(peekOnboardingCallbackUrl()).toBe('/agent/abc?message=hi');
  });

  it('should keep the stashed value across peeks and clear it on consume', () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fdiscover');

    expect(peekOnboardingCallbackUrl()).toBe('/discover');
    expect(consumeOnboardingCallbackUrl()).toBe('/discover');
    expect(peekOnboardingCallbackUrl()).toBeUndefined();
    expect(consumeOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should not stash when callbackUrl is missing or unsafe', () => {
    stashOnboardingCallbackUrl('?step=2');
    expect(peekOnboardingCallbackUrl()).toBeUndefined();

    stashOnboardingCallbackUrl(`?callbackUrl=${encodeURIComponent('https://evil.com')}`);
    expect(peekOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should not clobber an existing stash with internal navigations', () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fdiscover');
    stashOnboardingCallbackUrl('?entry=skip');

    expect(peekOnboardingCallbackUrl()).toBe('/discover');
  });
});

describe('resolvePostOnboardingTargetUrl', () => {
  it('should preserve an explicit task-mode callback', () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2F%3Fonboarding%3Dtask');

    expect(resolvePostOnboardingTargetUrl()).toBe('/?onboarding=task');
    expect(peekOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should use the stashed callbackUrl when one exists', () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fagent%2Fabc%3Fmessage%3Dhi');

    expect(resolvePostOnboardingTargetUrl()).toBe('/agent/abc?message=hi');
    expect(peekOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should return the default home without opting into task mode when no callbackUrl exists', () => {
    expect(resolvePostOnboardingTargetUrl()).toBe('/');
  });
});

describe('clearStaleOnboardingCallbackUrl', () => {
  beforeEach(() => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fdiscover');
  });

  it('should clear a stale stash on a fresh top-level entry without callbackUrl', () => {
    clearStaleOnboardingCallbackUrl('/onboarding', '');

    expect(peekOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should clear when the supplied callbackUrl is unsafe', () => {
    clearStaleOnboardingCallbackUrl(
      '/onboarding',
      `?callbackUrl=${encodeURIComponent('https://evil.com')}`,
    );

    expect(peekOnboardingCallbackUrl()).toBeUndefined();
  });

  it('should keep the stash when a valid callbackUrl is present', () => {
    clearStaleOnboardingCallbackUrl('/onboarding', '?callbackUrl=%2Fsettings');

    expect(peekOnboardingCallbackUrl()).toBe('/discover');
  });

  it('should keep the stash on shared-prefix re-entries carrying a step param', () => {
    clearStaleOnboardingCallbackUrl('/onboarding', '?step=1');

    expect(peekOnboardingCallbackUrl()).toBe('/discover');
  });

  it('should keep the stash on branch paths', () => {
    clearStaleOnboardingCallbackUrl('/onboarding/agent', '');
    clearStaleOnboardingCallbackUrl('/onboarding/classic', '?entry=skip');

    expect(peekOnboardingCallbackUrl()).toBe('/discover');
  });
});
