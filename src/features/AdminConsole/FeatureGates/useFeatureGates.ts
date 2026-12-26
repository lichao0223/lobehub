'use client';

import type { AdminConsoleFeatureGateId } from '@lobechat/types';

import { useUserStore } from '@/store/user';

import { isFeatureGateVisible } from './visibilityModel';

/**
 * Whether the entry point behind `gateId` must be rendered for the current
 * user — see `isFeatureGateVisible` for the rule and its rationale (CUST-030).
 *
 * Reads the snapshot the server puts on the user bootstrap, so the decision
 * needs no request of its own. Before user state loads (and against a server
 * that predates the field) every gate answers `true`, so the default deployment
 * never loses an entry point.
 */
export const useFeatureGateEnabled = (gateId: AdminConsoleFeatureGateId): boolean =>
  isFeatureGateVisible({
    gate: useUserStore((s) => s.userState?.featureGates?.[gateId]),
    isAdmin: useUserStore((s) => s.userState?.isAdmin),
  });
