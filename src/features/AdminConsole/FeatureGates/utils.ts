import type {
  AdminConsoleFeatureGate,
  AdminConsoleFeatureGateId,
  AdminConsoleFeatureGatesConfig,
} from '@lobechat/types';
import { ADMIN_FEATURE_GATE_IDS, DEFAULT_ADMIN_FEATURE_GATES } from '@lobechat/types';

/** The gate map every consumer reads: one entry per known gate, never sparse. */
export type GatesMap = Record<AdminConsoleFeatureGateId, AdminConsoleFeatureGate>;

/** Entry gates hide an entry point; the auth gate refuses a sign-in side effect. */
export type GateKind = 'auth' | 'entry';

export interface GateCopy {
  /** One-line summary shown in the feature column. */
  descKey: string;
  /** Entry points that stop rendering, listed in the close confirmation. */
  entryKeys: string[];
  kind: GateKind;
  nameKey: string;
}

/** Copy keys per gate, kept beside the data shape so both stay in step. */
export const GATE_COPY = {
  createAgent: {
    descKey: 'featureGates.gate.createAgent.desc',
    entryKeys: [
      'featureGates.gate.createAgent.entries.primary',
      'featureGates.gate.createAgent.entries.sidebar',
    ],
    kind: 'entry',
    nameKey: 'featureGates.gate.createAgent.name',
  },
  marketplace: {
    descKey: 'featureGates.gate.marketplace.desc',
    entryKeys: [
      'featureGates.gate.marketplace.entries.sidebar',
      'featureGates.gate.marketplace.entries.menu',
    ],
    kind: 'entry',
    nameKey: 'featureGates.gate.marketplace.name',
  },
  subscriptionAccounts: {
    descKey: 'featureGates.gate.subscriptionAccounts.desc',
    entryKeys: [
      'featureGates.gate.subscriptionAccounts.entries.settings',
      'featureGates.gate.subscriptionAccounts.entries.capacity',
    ],
    kind: 'entry',
    nameKey: 'featureGates.gate.subscriptionAccounts.name',
  },
  ssoAutoProvision: {
    descKey: 'featureGates.gate.ssoAutoProvision.desc',
    entryKeys: [],
    kind: 'auth',
    nameKey: 'featureGates.gate.ssoAutoProvision.name',
  },
} as const satisfies Record<AdminConsoleFeatureGateId, GateCopy>;

/** Whether the gate refuses an account-less SSO sign-in (no exception list). */
export const isAuthGate = (gateId: AdminConsoleFeatureGateId): boolean =>
  GATE_COPY[gateId].kind === 'auth';

const FALLBACK_GATE: AdminConsoleFeatureGate = { enabled: true, excludeUserIds: [] };

/**
 * Every gate row the page renders, filled with the all-open default.
 *
 * The server already normalizes the read, but the page still fills every known
 * id so a missing row can never make a gate disappear from the console. A gate
 * the server did not mention stays open.
 */
export const normalizeGates = (gates?: AdminConsoleFeatureGatesConfig['gates']): GatesMap => {
  const result = {} as GatesMap;

  for (const id of ADMIN_FEATURE_GATE_IDS) {
    const fallback = DEFAULT_ADMIN_FEATURE_GATES.gates[id] ?? FALLBACK_GATE;
    const stored = gates?.[id];
    result[id] = {
      enabled: stored?.enabled ?? fallback.enabled,
      excludeUserIds: [...(stored?.excludeUserIds ?? fallback.excludeUserIds)],
    };
  }

  return result;
};

/**
 * Build the write payload for one changed gate.
 *
 * The server replaces the whole gate map, so every rendered row is sent: a
 * gate left out would be written back as open.
 */
export const toUpdateGates = (
  gates: GatesMap,
  gateId: AdminConsoleFeatureGateId,
  next: AdminConsoleFeatureGate,
): GatesMap => ({
  ...gates,
  [gateId]: { enabled: next.enabled, excludeUserIds: [...next.excludeUserIds] },
});

/** Header counters: how many gates are open and closed. */
export const summarizeGates = (gates: GatesMap) => {
  const values = ADMIN_FEATURE_GATE_IDS.map((id) => gates[id]);
  const open = values.filter((gate) => gate.enabled).length;

  return { closed: values.length - open, open };
};
