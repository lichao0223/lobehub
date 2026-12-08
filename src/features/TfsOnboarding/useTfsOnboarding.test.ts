import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stashOnboardingCallbackUrl } from '@/utils/onboardingRedirect';

import { useTfsOnboarding } from './useTfsOnboarding';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  finishOnboarding: vi.fn().mockResolvedValue(undefined),
  navigate: vi.fn(),
  refresh: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/services/tfs', () => ({ tfsService: { connect: mocks.connect } }));
vi.mock('@/store/tfs/action', () => ({ tfsActions: { refresh: mocks.refresh } }));
vi.mock('@/store/user', () => ({
  useUserStore: (selector: (state: { finishOnboarding: unknown }) => unknown) =>
    selector({ finishOnboarding: mocks.finishOnboarding }),
}));

beforeEach(() => {
  sessionStorage.clear();
  mocks.connect.mockReset();
  mocks.finishOnboarding.mockClear();
  mocks.navigate.mockClear();
  mocks.refresh.mockClear();
});

const renderSetup = () => renderHook(() => useTfsOnboarding());

describe('useTfsOnboarding', () => {
  it('is not submittable until both fields have content', () => {
    const { result } = renderSetup();

    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.setUsername('  '));
    act(() => result.current.setPassword('secret'));
    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.setUsername('DOMAIN\\alice'));
    expect(result.current.canSubmit).toBe(true);
  });

  it('verifies against TFS, finishes onboarding and returns to the stashed target', async () => {
    stashOnboardingCallbackUrl('?callbackUrl=%2Fagent%2Fabc');
    mocks.connect.mockResolvedValue({});
    const { result } = renderSetup();

    act(() => result.current.setUsername(' DOMAIN\\alice '));
    act(() => result.current.setPassword('secret'));
    await act(async () => {
      await result.current.handleNext();
    });

    expect(mocks.connect).toHaveBeenCalledWith({
      authType: 'ntlm',
      secret: 'secret',
      username: 'DOMAIN\\alice',
    });
    expect(mocks.finishOnboarding).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/agent/abc');
  });

  it('surfaces the TFS rejection and does not advance on wrong credentials', async () => {
    mocks.connect.mockRejectedValue(new Error('TFS rejected the credentials.'));
    const { result } = renderSetup();

    act(() => result.current.setUsername('alice'));
    act(() => result.current.setPassword('wrong'));
    await act(async () => {
      await result.current.handleNext();
    });

    expect(result.current.error).toBe('TFS rejected the credentials.');
    expect(mocks.finishOnboarding).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    // Still usable for a retry with the corrected password.
    expect(result.current.canSubmit).toBe(true);
  });

  it('binds once even when 下一步 is double clicked', async () => {
    mocks.connect.mockResolvedValue({});
    const { result } = renderSetup();

    act(() => result.current.setUsername('alice'));
    act(() => result.current.setPassword('secret'));
    await act(async () => {
      await Promise.all([result.current.handleNext(), result.current.handleNext()]);
    });

    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.finishOnboarding).toHaveBeenCalledTimes(1);
  });

  it('skips without touching TFS', async () => {
    const { result } = renderSetup();

    await act(async () => {
      await result.current.handleSkip();
    });

    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.finishOnboarding).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/');
  });
});
