// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { profileRouter } from './profile';

/**
 * CUST-030: the entry-point snapshot on the user bootstrap.
 *
 * The payload is a user-facing one, so the property under test is what it must
 * NOT contain: the ids of excepted accounts are an administrator-only fact and
 * must never ride along. The other property is that the switch value stays RAW —
 * the administrator bypass is a client-side rule, so folding it into `enabled`
 * here would make the admin console show a switch that is off as on.
 */

const mocks = vi.hoisted(() => ({
  countUpTo: vi.fn(),
  getFeatureGatesConfig: vi.fn(),
  getLabsConfig: vi.fn(),
  getReferralStatus: vi.fn(),
  getRole: vi.fn(),
  getSubscriptionPlan: vi.fn(),
  getUserState: vi.fn(),
  hasMoreThanN: vi.fn(),
}));

vi.mock('@/libs/trpc/lambda/middleware', () => ({
  // `ctx.serverDB` comes from the caller below; the real middleware would open the app pool.
  serverDatabase: async (opts: any) => opts.next({ ctx: opts.ctx }),
}));

vi.mock('@lobechat/database', () => ({
  AdminConsoleModel: class {
    getRole = mocks.getRole;
  },
  AdminConsoleSettingsModel: class {
    getFeatureGatesConfig = mocks.getFeatureGatesConfig;
    getLabsConfig = mocks.getLabsConfig;
  },
}));

vi.mock('@/business/server/user', () => ({
  getReferralStatus: mocks.getReferralStatus,
  getSubscriptionPlan: mocks.getSubscriptionPlan,
  onUserActivityForBusiness: vi.fn(),
}));

vi.mock('@/database/models/message', () => ({
  MessageModel: class {
    countUpTo = mocks.countUpTo;
  },
}));
vi.mock('@/database/models/session', () => ({
  SessionModel: class {
    hasMoreThanN = mocks.hasMoreThanN;
  },
}));
vi.mock('@/database/models/user', () => ({
  UserModel: class {
    getUserState = mocks.getUserState;
  },
}));
vi.mock('@/server/modules/KeyVaultsEncrypt', () => ({
  KeyVaultsGateKeeper: { getUserKeyVaults: vi.fn() },
}));
vi.mock('@/server/modules/S3');
vi.mock('@/server/services/user');
vi.mock('@/server/services/understanding/service', () => ({
  createUnderstandingService: vi.fn(),
}));
vi.mock('@/server/services/taskRecommendation/service', () => ({
  createTaskRecommendationService: vi.fn(),
  TaskRecommendationNotFoundError: class extends Error {},
}));
vi.mock('@/server/utils/scheduleAfterResponse', () => ({ after: vi.fn() }));

const CALLER_ID = 'user_caller00000000000000000001';
const OTHER_ID = 'user_other000000000000000000001';

const givenConfig = (gates: Record<string, { enabled: boolean; excludeUserIds: string[] }>) =>
  mocks.getFeatureGatesConfig.mockResolvedValue({
    config: { gates },
    updatedAt: null,
    updatedBy: null,
  });

const readState = async () =>
  profileRouter.createCaller({ serverDB: {}, userId: CALLER_ID } as any).getUserState();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.countUpTo.mockResolvedValue(0);
  mocks.hasMoreThanN.mockResolvedValue(false);
  mocks.getReferralStatus.mockResolvedValue(undefined);
  mocks.getSubscriptionPlan.mockResolvedValue(undefined);
  mocks.getRole.mockResolvedValue('member');
  mocks.getUserState.mockResolvedValue({
    email: 'user@example.com',
    preference: {},
    settings: {},
  });
  // The Labs slice is not under test here; keep it in `user` mode — the default
  // for an unscoped deployment, and the mode that used to blank `isAdmin` and
  // so silently drop the administrator bypass the gates rely on.
  mocks.getLabsConfig.mockResolvedValue({
    config: { flags: {}, mode: 'user' },
    updatedAt: null,
    updatedBy: null,
  });
  givenConfig({});
});

describe('userRouter.getUserState with feature gates (CUST-030)', () => {
  it('returns one entry per known gate, dense', async () => {
    const state = await readState();

    expect(Object.keys(state.featureGates ?? {}).sort()).toEqual([
      'createAgent',
      'marketplace',
      'ssoAutoProvision',
      'subscriptionAccounts',
    ]);
  });

  it('never leaks the exception list — only this caller own exception flag', async () => {
    givenConfig({
      createAgent: { enabled: false, excludeUserIds: [CALLER_ID, OTHER_ID] },
      marketplace: { enabled: false, excludeUserIds: [OTHER_ID] },
    });

    const state = await readState();

    for (const gate of Object.values(state.featureGates ?? {})) {
      expect(Object.keys(gate).sort()).toEqual(['enabled', 'excepted']);
    }

    // The serialized payload must not carry another account's id anywhere.
    const serialized = JSON.stringify(state.featureGates);
    expect(serialized).not.toContain(OTHER_ID);
    expect(serialized).not.toContain('excludeUserIds');

    expect(state.featureGates?.createAgent).toEqual({ enabled: false, excepted: true });
    expect(state.featureGates?.marketplace).toEqual({ enabled: false, excepted: false });
    expect(state.featureGates?.subscriptionAccounts).toEqual({ enabled: true, excepted: false });
    expect(state.featureGates?.ssoAutoProvision).toEqual({ enabled: true, excepted: false });
  });

  it('keeps `enabled` raw instead of folding the administrator bypass in', async () => {
    // The console must keep painting the real switch state, so an administrator
    // sees `enabled: false` here and the client applies the bypass itself.
    mocks.getRole.mockResolvedValue('admin');
    givenConfig({ createAgent: { enabled: false, excludeUserIds: [] } });

    const state = await readState();

    // A `user`-mode deployment must still report the role: without it the client
    // gate has no administrator bypass and an admin loses the entry point.
    expect(state.labsMode).toBe('user');
    expect(state.isAdmin).toBe(true);
    expect(state.featureGates?.createAgent).toEqual({ enabled: false, excepted: false });
  });

  it('answers every gate open when the deployment never saved the slice', async () => {
    // `getFeatureGatesConfig` on an unwritten row resolves to `{}`; an upgrade
    // must not hide an entry point on its own.
    givenConfig({});

    const state = await readState();

    expect(state.featureGates).toEqual({
      createAgent: { enabled: true, excepted: false },
      marketplace: { enabled: true, excepted: false },
      ssoAutoProvision: { enabled: true, excepted: false },
      subscriptionAccounts: { enabled: true, excepted: false },
    });
  });

  it('reads a legacy row without ssoAutoProvision as open', async () => {
    // A row saved before the gate existed only carries the two entry gates.
    givenConfig({
      createAgent: { enabled: false, excludeUserIds: [] },
      marketplace: { enabled: true, excludeUserIds: [] },
    });

    const state = await readState();

    expect(state.featureGates?.createAgent).toEqual({ enabled: false, excepted: false });
    expect(state.featureGates?.subscriptionAccounts).toEqual({ enabled: true, excepted: false });
    expect(state.featureGates?.ssoAutoProvision).toEqual({ enabled: true, excepted: false });
  });
});
