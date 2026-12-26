import { describe, expect, it } from 'vitest';

import { GATE_COPY, isAuthGate, normalizeGates, summarizeGates, toUpdateGates } from './utils';

describe('admin feature gates helpers', () => {
  it('fills every known gate with the open default when the stored row is empty', () => {
    expect(normalizeGates(undefined)).toEqual({
      createAgent: { enabled: true, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
      subscriptionAccounts: { enabled: true, excludeUserIds: [] },
      ssoAutoProvision: { enabled: true, excludeUserIds: [] },
    });
    expect(normalizeGates({})).toEqual({
      createAgent: { enabled: true, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
      subscriptionAccounts: { enabled: true, excludeUserIds: [] },
      ssoAutoProvision: { enabled: true, excludeUserIds: [] },
    });
  });

  it('keeps stored states and copies the id list', () => {
    const ids = ['u_1'];
    const gates = normalizeGates({
      createAgent: { enabled: false, excludeUserIds: ids },
      subscriptionAccounts: { enabled: false, excludeUserIds: [] },
      ssoAutoProvision: { enabled: false, excludeUserIds: [] },
    });

    expect(gates.createAgent).toEqual({ enabled: false, excludeUserIds: ['u_1'] });
    expect(gates.createAgent.excludeUserIds).not.toBe(ids);
    expect(gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
    expect(gates.subscriptionAccounts).toEqual({ enabled: false, excludeUserIds: [] });
    expect(gates.ssoAutoProvision).toEqual({ enabled: false, excludeUserIds: [] });
  });

  it('sends the whole gate map with only the changed gate replaced', () => {
    const gates = normalizeGates({
      marketplace: { enabled: false, excludeUserIds: ['u_2'] },
    });

    expect(
      toUpdateGates(gates, 'createAgent', { enabled: false, excludeUserIds: ['u_1'] }),
    ).toEqual({
      createAgent: { enabled: false, excludeUserIds: ['u_1'] },
      marketplace: { enabled: false, excludeUserIds: ['u_2'] },
      subscriptionAccounts: { enabled: true, excludeUserIds: [] },
      ssoAutoProvision: { enabled: true, excludeUserIds: [] },
    });
  });

  it('counts open and closed gates for the header summary', () => {
    expect(summarizeGates(normalizeGates(undefined))).toEqual({ closed: 0, open: 4 });
    expect(
      summarizeGates(
        normalizeGates({
          marketplace: { enabled: false, excludeUserIds: [] },
          ssoAutoProvision: { enabled: false, excludeUserIds: [] },
        }),
      ),
    ).toEqual({ closed: 2, open: 2 });
  });

  it('labels every gate id and marks only ssoAutoProvision as an auth gate', () => {
    expect(Object.keys(GATE_COPY).sort()).toEqual([
      'createAgent',
      'marketplace',
      'ssoAutoProvision',
      'subscriptionAccounts',
    ]);
    expect(isAuthGate('createAgent')).toBe(false);
    expect(isAuthGate('marketplace')).toBe(false);
    expect(isAuthGate('subscriptionAccounts')).toBe(false);
    expect(isAuthGate('ssoAutoProvision')).toBe(true);
    expect(GATE_COPY.subscriptionAccounts.entryKeys).toEqual([
      'featureGates.gate.subscriptionAccounts.entries.settings',
      'featureGates.gate.subscriptionAccounts.entries.capacity',
    ]);
    expect(GATE_COPY.ssoAutoProvision.entryKeys).toEqual([]);
  });
});
