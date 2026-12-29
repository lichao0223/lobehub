import { describe, expect, it } from 'vitest';

import { isIsolatedWorktreeCheckout, requiresIsolatedWorktree } from './deviceIsolation';

describe('requiresIsolatedWorktree', () => {
  it('isolates every machine in the workspace shared pool', () => {
    // The pool is what several members can land on, whoever put the machine
    // there: the admin console, a member sharing their own machine, a direct
    // `lh connect --workspace` published afterwards. One rule for all three.
    expect(requiresIsolatedWorktree({ visibility: 'public' })).toBe(true);
  });

  it('leaves private enrollments and personal devices to the member preference', () => {
    // `workspaceId` is deliberately not part of the input: a workspace enrollment
    // alone never forces isolation (see the rule on `requiresIsolatedWorktree`).
    expect(requiresIsolatedWorktree({ visibility: 'private' })).toBe(false);
    expect(requiresIsolatedWorktree({ visibility: null })).toBe(false);
    expect(requiresIsolatedWorktree({})).toBe(false);
    expect(requiresIsolatedWorktree(undefined)).toBe(false);
  });

  it('still isolates an admin share when the row does not carry a visibility', () => {
    // Projections that predate `visibility` (or admin-console reads that select
    // a narrower shape) must land on the stricter side, never the looser one.
    expect(requiresIsolatedWorktree({ shareOrigin: 'admin' })).toBe(true);
    expect(requiresIsolatedWorktree({ shareOrigin: 'user' })).toBe(false);
    expect(requiresIsolatedWorktree({ shareOrigin: null })).toBe(false);
  });

  it('reads the device list projection of the same fact on the client', () => {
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

  it('accepts a worktree picked by hand, which records no isWorktree flag', () => {
    // The branch menu's "new worktree" writes `activeWorktree` only; a distinct
    // path is the same evidence the client's `isWorktreeCheckout` reads.
    expect(
      isIsolatedWorktreeCheckout({
        git: { activeWorktree: '/home/me/.lobehub/worktrees/repo-1/fix', branch: 'lobehub/fix' },
        path: '/repo',
      }),
    ).toBe(true);
  });

  it('rejects the source checkout, a bare branch and a missing config', () => {
    expect(isIsolatedWorktreeCheckout({ git: { isWorktree: false }, path: '/repo' })).toBe(false);
    expect(isIsolatedWorktreeCheckout({ git: { branch: 'main' }, path: '/repo' })).toBe(false);
    expect(
      isIsolatedWorktreeCheckout({ git: { activeWorktree: '/repo' }, path: '/repo' }),
    ).toBe(false);
    expect(isIsolatedWorktreeCheckout({ path: '/repo' })).toBe(false);
    expect(isIsolatedWorktreeCheckout(undefined)).toBe(false);
  });
});
