import { describe, expect, it } from 'vitest';

import { isIsolatedWorktreeCheckout, requiresIsolatedWorktree } from './deviceIsolation';

describe('requiresIsolatedWorktree', () => {
  it('isolates a machine an administrator shared into the workspace', () => {
    expect(requiresIsolatedWorktree({ shareOrigin: 'admin' })).toBe(true);
  });

  it('leaves member-shared and personal devices to the member preference', () => {
    expect(requiresIsolatedWorktree({ shareOrigin: 'user' })).toBe(false);
    expect(requiresIsolatedWorktree({ shareOrigin: null })).toBe(false);
    expect(requiresIsolatedWorktree({})).toBe(false);
    expect(requiresIsolatedWorktree(undefined)).toBe(false);
  });

  it('reads the device list projection of the same column on the client', () => {
    // `DeviceListItem.sharedByAdmin` is the client-side name of
    // `devices.share_origin = 'admin'`; the composer only has this shape.
    expect(requiresIsolatedWorktree({ sharedByAdmin: true })).toBe(true);
    expect(requiresIsolatedWorktree({ sharedByAdmin: false })).toBe(false);
  });
});

describe('isIsolatedWorktreeCheckout', () => {
  it('accepts a linked worktree the app or the user selected', () => {
    expect(
      isIsolatedWorktreeCheckout({
        git: { activeWorktree: '/home/me/.lobehub/worktrees/repo-1/quiet-hill', isWorktree: true },
        path: '/repo',
      }),
    ).toBe(true);
  });

  it('rejects the source checkout, a bare branch and a missing config', () => {
    expect(isIsolatedWorktreeCheckout({ git: { isWorktree: false }, path: '/repo' })).toBe(false);
    expect(isIsolatedWorktreeCheckout({ git: { branch: 'main' }, path: '/repo' })).toBe(false);
    expect(isIsolatedWorktreeCheckout({ path: '/repo' })).toBe(false);
    expect(isIsolatedWorktreeCheckout(undefined)).toBe(false);
  });
});
