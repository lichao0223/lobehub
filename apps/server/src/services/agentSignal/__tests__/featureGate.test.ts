// @vitest-environment node
import {
  hasUserTurnedSelfLearningOff,
  isAgentSignalEnabledForUser,
  isNightlyReviewEnabledForUser,
  isNightlyReviewEnabledInPreference,
  resetAgentSignalUserGateCache,
} from '../featureGate';

const mocks = vi.hoisted(() => ({
  getServerFeatureFlagsStateFromRuntimeConfig: vi.fn(),
  getUserPreference: vi.fn(),
  resolveEffectiveLabForPreference: vi.fn(),
  resolveNightlyReviewGate: vi.fn(),
  userModelConstructor: vi.fn(),
}));

vi.mock('@/server/featureFlags', () => ({
  getServerFeatureFlagsStateFromRuntimeConfig: mocks.getServerFeatureFlagsStateFromRuntimeConfig,
}));

vi.mock('@/business/server/adminConsole/labs', () => ({
  resolveEffectiveLabForPreference: mocks.resolveEffectiveLabForPreference,
  resolveNightlyReviewGate: mocks.resolveNightlyReviewGate,
}));

vi.mock('@/database/models/user', () => ({
  UserModel: class {
    constructor(...args: unknown[]) {
      mocks.userModelConstructor(...args);
    }

    getUserPreference = mocks.getUserPreference;
  },
}));

describe('isAgentSignalEnabledForUser', () => {
  const db = {} as never;

  beforeEach(() => {
    vi.clearAllMocks();
    resetAgentSignalUserGateCache();
    // A stale rollout flag must no longer decide anything.
    mocks.getServerFeatureFlagsStateFromRuntimeConfig.mockResolvedValue({
      enableAgentSelfIteration: true,
    });
    // `user` mode (the upstream default) returns the stored lab unchanged.
    mocks.resolveEffectiveLabForPreference.mockImplementation(
      async (_db: unknown, preference: { lab?: Record<string, boolean> } | null | undefined) =>
        preference?.lab,
    );
  });

  /**
   * ROOT CAUSE: two switches gated self-evolution — the `agent_self_iteration` server flag for
   * the background pipeline and Labs → Self-evolving for expertise. The Labs switch is now the
   * single user-level gate.
   */
  it('reads the Labs Self-evolving switch instead of the feature flag', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableSelfLearning: false } });

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(false);
    expect(mocks.userModelConstructor).toHaveBeenCalledWith(db, 'user-1');
    expect(mocks.getServerFeatureFlagsStateFromRuntimeConfig).not.toHaveBeenCalled();
  });

  it('enables the user when the Labs switch is on', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableSelfLearning: true } });

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(true);
  });

  it('treats a missing preference or lab section as off', async () => {
    mocks.getUserPreference.mockResolvedValue(undefined);
    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(false);

    mocks.getUserPreference.mockResolvedValue({});
    await expect(isAgentSignalEnabledForUser(db, 'user-2')).resolves.toBe(false);
  });

  it('uses an already loaded preference without reading the database', async () => {
    await expect(
      isAgentSignalEnabledForUser(db, 'user-1', {
        preference: { lab: { enableSelfLearning: true } },
      }),
    ).resolves.toBe(true);
    await expect(
      isAgentSignalEnabledForUser(db, 'user-1', { preference: undefined }),
    ).resolves.toBe(false);
    expect(mocks.getUserPreference).not.toHaveBeenCalled();
  });

  it('reuses one read per user within the cache window', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableSelfLearning: true } });

    await isAgentSignalEnabledForUser(db, 'user-1');
    await isAgentSignalEnabledForUser(db, 'user-1');

    expect(mocks.getUserPreference).toHaveBeenCalledOnce();
  });

  it('fails closed when the preference read errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getUserPreference.mockRejectedValue(new Error('db down'));

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(false);
    consoleError.mockRestore();
  });

  // CUST-009: in admin-managed Labs mode the deployment owns the switch.
  it('admin mode: enables the switch even when the user never turned it on', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableSelfLearning: false } });
    mocks.resolveEffectiveLabForPreference.mockResolvedValue({ enableSelfLearning: true });

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(true);
  });

  it('admin mode: disables the switch even when the user turned it on', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableSelfLearning: true } });
    mocks.resolveEffectiveLabForPreference.mockResolvedValue({ enableSelfLearning: false });

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(false);
  });

  it('user mode: passes the personal switch through', async () => {
    const preference = { lab: { enableSelfLearning: true } };
    mocks.getUserPreference.mockResolvedValue(preference);

    await expect(isAgentSignalEnabledForUser(db, 'user-1')).resolves.toBe(true);
    expect(mocks.resolveEffectiveLabForPreference).toHaveBeenCalledWith(db, preference);
  });
});

describe('isNightlyReviewEnabledForUser', () => {
  const db = {} as never;

  beforeEach(() => {
    vi.clearAllMocks();
    // `user` mode (the upstream default): the deployment does not own the switch.
    mocks.resolveNightlyReviewGate.mockResolvedValue(undefined);
  });

  /**
   * Nightly review is on by default: Labs → Self-evolving off, or no preference at all,
   * still runs it. Only its own switch set to `false` turns it off.
   */
  it.each([
    [undefined, true],
    [{}, true],
    [{ lab: { enableSelfLearning: false } }, true],
    [{ lab: { enableNightlyReview: true } }, true],
    [{ lab: { enableNightlyReview: false, enableSelfLearning: true } }, false],
  ])('reads %j as %s', async (preference, expected) => {
    await expect(isNightlyReviewEnabledInPreference(db, preference as never)).resolves.toBe(
      expected,
    );

    mocks.getUserPreference.mockResolvedValue(preference);
    await expect(isNightlyReviewEnabledForUser(db, 'user-1')).resolves.toBe(expected);
  });

  // CUST-009: in admin-managed Labs mode the deployment flag owns the switch.
  it('admin mode: enables nightly review even when the user switched it off', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableNightlyReview: false } });
    mocks.resolveNightlyReviewGate.mockResolvedValue(true);

    await expect(isNightlyReviewEnabledForUser(db, 'user-1')).resolves.toBe(true);
  });

  it('admin mode: disables nightly review even when the user turned it on', async () => {
    mocks.getUserPreference.mockResolvedValue({ lab: { enableNightlyReview: true } });
    mocks.resolveNightlyReviewGate.mockResolvedValue(false);

    await expect(isNightlyReviewEnabledForUser(db, 'user-1')).resolves.toBe(false);
  });

  it('user mode: reads the personal switch off the preference', async () => {
    const preference = { lab: { enableNightlyReview: true } };
    mocks.getUserPreference.mockResolvedValue(preference);

    await expect(isNightlyReviewEnabledForUser(db, 'user-1')).resolves.toBe(true);
    expect(mocks.getUserPreference).toHaveBeenCalledOnce();
  });

  it('fails closed when the preference read errors', async () => {
    mocks.getUserPreference.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(isNightlyReviewEnabledForUser(db, 'user-1')).resolves.toBe(false);
  });
});

describe('hasUserTurnedSelfLearningOff', () => {
  const db = {} as never;

  it.each([
    ['an untouched switch', undefined, false],
    ['no lab section value', { lab: {} }, false],
    ['a switch turned on', { lab: { enableSelfLearning: true } }, false],
    ['a switch turned off', { lab: { enableSelfLearning: false } }, true],
  ])('reads %s', async (_, preference, expected) => {
    mocks.getUserPreference.mockResolvedValue(preference);

    await expect(hasUserTurnedSelfLearningOff(db, 'user-1')).resolves.toBe(expected);
  });

  it('counts a failed read as switched off', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getUserPreference.mockRejectedValue(new Error('db down'));

    await expect(hasUserTurnedSelfLearningOff(db, 'user-1')).resolves.toBe(true);
    error.mockRestore();
  });
});
