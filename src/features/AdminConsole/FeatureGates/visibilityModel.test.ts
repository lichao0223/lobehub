import { describe, expect, it } from 'vitest';

import { isFeatureGateVisible } from './visibilityModel';

/**
 * CUST-030: the client-side visibility rule.
 *
 *   visible = gate.enabled || user.isAdmin || gate.excepted
 *
 * The two properties worth pinning down are the administrator/exception bypass
 * (an entry point must never disappear for the people who own the switch) and
 * fail-open (a missing snapshot is "every gate open", never "every gate shut").
 */
describe('isFeatureGateVisible', () => {
  it('renders the entry point for everyone while the switch is on', () => {
    const gate = { enabled: true, excepted: false };

    expect(isFeatureGateVisible({ gate, isAdmin: false })).toBe(true);
    expect(isFeatureGateVisible({ gate, isAdmin: true })).toBe(true);
    // The exception list has no effect while the gate is open.
    expect(isFeatureGateVisible({ gate: { enabled: true, excepted: true }, isAdmin: false })).toBe(
      true,
    );
  });

  it('keeps the entry point for an administrator when the switch is off', () => {
    // An administrator who could not reach the entry point could not verify
    // the switch either.
    expect(isFeatureGateVisible({ gate: { enabled: false, excepted: false }, isAdmin: true })).toBe(
      true,
    );
  });

  it('keeps the entry point for an excepted account when the switch is off', () => {
    expect(isFeatureGateVisible({ gate: { enabled: false, excepted: true }, isAdmin: false })).toBe(
      true,
    );
  });

  it('hides the entry point from a normal user when the switch is off', () => {
    expect(
      isFeatureGateVisible({ gate: { enabled: false, excepted: false }, isAdmin: false }),
    ).toBe(false);
  });

  it('fails open when the gate is missing from the snapshot', () => {
    // An older server, or a cached payload written before the field existed.
    expect(isFeatureGateVisible({ gate: undefined, isAdmin: false })).toBe(true);
    expect(isFeatureGateVisible({ gate: undefined, isAdmin: true })).toBe(true);
  });

  it('fails open before user state loads at all', () => {
    // `useUserStore` answers `undefined` for both inputs until the bootstrap
    // resolves; the sidebar must not flicker every entry point away.
    expect(isFeatureGateVisible({})).toBe(true);
  });

  it('treats a missing role flag as "not an administrator"', () => {
    // A closed gate with an unloaded role must not be read as an admin bypass.
    expect(isFeatureGateVisible({ gate: { enabled: false, excepted: false } })).toBe(false);
  });
});
