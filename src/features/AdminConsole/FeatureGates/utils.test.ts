import { describe, expect, it } from 'vitest';

import { normalizeGates, summarizeGates, toUpdateGates } from './utils';

describe('admin feature gates helpers', () => {
  it('fills every known gate with the open default when the stored row is empty', () => {
    expect(normalizeGates(undefined)).toEqual({
      createAgent: { enabled: true, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
    });
    expect(normalizeGates({})).toEqual({
      createAgent: { enabled: true, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
    });
  });

  it('keeps stored states and copies the id list', () => {
    const ids = ['u_1'];
    const gates = normalizeGates({ createAgent: { enabled: false, excludeUserIds: ids } });

    expect(gates.createAgent).toEqual({ enabled: false, excludeUserIds: ['u_1'] });
    expect(gates.createAgent.excludeUserIds).not.toBe(ids);
    expect(gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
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
    });
  });

  it('counts open and closed gates for the header summary', () => {
    expect(summarizeGates(normalizeGates(undefined))).toEqual({ closed: 0, open: 2 });
    expect(
      summarizeGates(normalizeGates({ marketplace: { enabled: false, excludeUserIds: [] } })),
    ).toEqual({ closed: 1, open: 1 });
  });
});
