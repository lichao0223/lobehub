import type { AdminConsoleFeatureGateVisibility } from '@lobechat/types';

/**
 * Client-side facts the feature gate depends on (CUST-030).
 *
 * `gate` is one entry of the `featureGates` snapshot the server puts on the
 * user bootstrap. It is `undefined` when the snapshot is missing — an older
 * server, or a cached payload written before the field existed.
 */
export interface FeatureGateVisibilityInput {
  gate?: AdminConsoleFeatureGateVisibility;
  /** Whether the caller is an administrator. Administrators always keep the entry point. */
  isAdmin?: boolean;
}

/**
 * Whether an entry point behind `gate` must be rendered for this user.
 *
 * CUST-030: a gate is a VISIBILITY switch, not a permission — when it is
 * closed the entry point is not rendered at all, so a normal user never sees a
 * control that would refuse them. The rule is fixed and lives here, once:
 *
 *   visible = gate.enabled || user.isAdmin || gate.excepted
 *
 * Two properties are load-bearing:
 *
 * 1. **Fail-open.** A missing snapshot, a missing gate key or a payload from a
 *    server that predates the field answers "visible". A broken or stale read
 *    must never hide a feature from the whole deployment — the same stance the
 *    server's resolver takes.
 * 2. **The administrator bypass is part of the rule.** An administrator who
 *    could not reach the entry point could not verify the switch either, so
 *    `isAdmin` is not an extra condition a caller may forget.
 *
 * Kept free of store imports so a plain data module (the search index, a test)
 * can share the rule without pulling the user store into its graph.
 */
export const isFeatureGateVisible = ({ gate, isAdmin }: FeatureGateVisibilityInput): boolean => {
  // Fail-open: no snapshot / no key for this gate / an older server.
  if (!gate) return true;

  // The switch is on — the exception list has no effect then.
  if (gate.enabled) return true;

  // Closed, but this account keeps the entry point.
  return isAdmin === true || gate.excepted === true;
};
