import { describe, expect, it } from 'vitest';

import { resolveAuthError } from './useAuthError';

describe('resolveAuthError', () => {
  it('keeps the retry action for a recoverable error', () => {
    expect(resolveAuthError('INVALID_PASSWORD')).toEqual({
      canRetry: true,
      code: 'INVALID_PASSWORD',
    });
  });

  // Regression: a disabled account used to see "an unknown error occurred" plus a retry
  // button that leads to an admin-only sign-in page it cannot use.
  it.each(['SSO_USER_DISABLED', 'USER_BANNED', 'SSO_SIGNUP_DISABLED'])(
    'drops retry for %s',
    (code) => {
      expect(resolveAuthError(code).canRetry).toBe(false);
    },
  );

  it('normalizes the code before matching it', () => {
    expect(resolveAuthError('sso-user-disabled')).toEqual({
      canRetry: false,
      code: 'SSO_USER_DISABLED',
    });
  });

  it('falls back to UNKNOWN and keeps retry when the param is missing', () => {
    expect(resolveAuthError(null)).toEqual({ canRetry: true, code: 'UNKNOWN' });
    expect(resolveAuthError('')).toEqual({ canRetry: true, code: 'UNKNOWN' });
  });
});
