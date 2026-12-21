// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { assertMarketAgentInstallEnabled } from '../marketAgentInstallGate';

/**
 * CUST-030: the server-side twin of the client's "add an agent from the Market"
 * gate.
 *
 * The action is constrained by two switches (`createAgent` and `marketplace`),
 * matching the client rule `visible = createAgent && marketplace`. The suite
 * pins the two properties that make the guard worth having:
 *
 * - closing EITHER switch refuses the action (a cosmetic switch would let a
 *   direct API call through);
 * - the administrator bypass and the exception list still apply, because they
 *   are folded into `isFeatureGateEnabledForUser` — the guard must not
 *   re-implement the rule and drift from it.
 */

const mocks = vi.hoisted(() => ({ isFeatureGateEnabledForUser: vi.fn() }));

vi.mock('@/business/server/adminConsole/featureGates', () => ({
  isFeatureGateEnabledForUser: mocks.isFeatureGateEnabledForUser,
}));

const db = {} as never;

/** Answers per gate id; anything unlisted is open. */
const givenGates = (closed: string[]) =>
  mocks.isFeatureGateEnabledForUser.mockImplementation(
    async (_db: unknown, gateId: string) => !closed.includes(gateId),
  );

describe('assertMarketAgentInstallEnabled', () => {
  it('allows the action while both switches are on', async () => {
    givenGates([]);

    await expect(assertMarketAgentInstallEnabled(db, 'user-1')).resolves.toBeUndefined();
  });

  it('refuses the action when `createAgent` is closed', async () => {
    givenGates(['createAgent']);

    await expect(assertMarketAgentInstallEnabled(db, 'user-1')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('refuses the action when `marketplace` is closed', async () => {
    givenGates(['marketplace']);

    await expect(assertMarketAgentInstallEnabled(db, 'user-1')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('asks the resolver about both gates for the calling user', async () => {
    givenGates([]);

    await assertMarketAgentInstallEnabled(db, 'user-42');

    expect(mocks.isFeatureGateEnabledForUser).toHaveBeenCalledWith(db, 'createAgent', 'user-42');
    expect(mocks.isFeatureGateEnabledForUser).toHaveBeenCalledWith(db, 'marketplace', 'user-42');
  });

  it('defers the administrator bypass and the exception list to the resolver', async () => {
    // The guard owns no rule of its own: when the resolver says "visible" (an
    // administrator, or an excepted account), the action is allowed.
    mocks.isFeatureGateEnabledForUser.mockResolvedValue(true);

    await expect(assertMarketAgentInstallEnabled(db, 'user-admin')).resolves.toBeUndefined();
  });

  it('fails open when the gate config cannot be read', async () => {
    // `isFeatureGateEnabledForUser` answers `true` on an unreadable config;
    // this suite pins that the guard inherits it instead of blocking installs.
    mocks.isFeatureGateEnabledForUser.mockResolvedValue(true);

    await expect(assertMarketAgentInstallEnabled(db, 'user-1')).resolves.toBeUndefined();
  });
});
