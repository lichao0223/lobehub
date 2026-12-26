import * as BaseUI from '@lobehub/ui';
import { useForm } from '@lobehub/ui/form';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SignInEmailStep } from '@/features/Auth/SignIn/SignInEmailStep';
import { SignInPasswordStep } from '@/features/Auth/SignIn/SignInPasswordStep';

import AuthAgreement, { useAuthAgreement } from './AuthAgreement';
import AuthFooterLinks from './AuthFooterLinks';

interface TransMockProps {
  components?: Record<string, ReactElement>;
  i18nKey: string;
}

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  Trans: ({ components, i18nKey }: TransMockProps) => (
    <>
      {i18nKey}
      {components?.terms}
      {components?.privacy}
    </>
  ),
}));

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const expectLinksToOpenInNewTabs = () => {
  const links = screen.getAllByRole('link');

  expect(links).toHaveLength(2);
  for (const link of links) {
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  }
};

describe('AuthAgreement', () => {
  it('should keep the passive agreement visible and open its links in new tabs', () => {
    render(<AuthAgreement />);

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('footer.agreement')).toBeTruthy();
    expectLinksToOpenInNewTabs();
  });

  it('should use the active agreement copy with the checkbox', () => {
    render(<AuthAgreement checked={false} onChange={vi.fn()} />);

    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.getByText('agreement.checkbox')).toBeTruthy();
    expectLinksToOpenInNewTabs();
  });
});

describe('SignInEmailStep', () => {
  it.each(['', 'invalid@', 'user@example.com'])(
    'should not validate or submit email %j when choosing OAuth',
    async (email) => {
      const onSubmit = vi.fn();
      const onSocialSignIn = vi.fn();
      const TestSignInEmailStep = () => {
        const form = useForm({ initialValues: { email }, onSubmit });

        return (
          <SignInEmailStep
            agreementChecked
            serverConfigInit
            continueWithAgreement={(next) => next()}
            form={form}
            isSocialOnly={false}
            loading={false}
            oAuthSSOProviders={['google']}
            passkeyLoading={null}
            setAgreementChecked={vi.fn()}
            showLegacyPasskey={false}
            showPasskey={false}
            socialLoading={null}
            onGoToSignup={vi.fn()}
            onPasskeySignIn={vi.fn()}
            onResetEmail={vi.fn()}
            onSetPassword={vi.fn()}
            onSocialSignIn={onSocialSignIn}
          />
        );
      };

      render(<TestSignInEmailStep />);
      const input = screen.getByRole('textbox');
      await act(async () => {
        fireEvent.blur(input);
        fireEvent.click(screen.getByRole('button', { name: /Google/ }));
      });

      expect(onSocialSignIn).toHaveBeenCalledExactlyOnceWith('google');
      expect(onSubmit).not.toHaveBeenCalled();
      expect(input).not.toHaveAttribute('aria-invalid', 'true');

      fireEvent.click(screen.getByRole('button', { name: 'betterAuth.signin.nextStep' }));
      await waitFor(() => {
        if (email === 'user@example.com') {
          expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ email });
        } else {
          expect(input).toHaveAttribute('aria-invalid', 'true');
          expect(onSubmit).not.toHaveBeenCalled();
        }
      });
    },
  );

  it('should hide the set-password entry for social-only accounts when only admins may sign in', () => {
    const TestSignInEmailStep = () => {
      const form = useForm<{ email: string }>();

      return (
        <SignInEmailStep
          agreementChecked
          isSocialOnly
          serverConfigInit
          continueWithAgreement={(next) => next()}
          form={form}
          loading={false}
          oAuthSSOProviders={[]}
          passkeyLoading={null}
          setAgreementChecked={vi.fn()}
          showLegacyPasskey={false}
          showPasskey={false}
          socialLoading={null}
          onGoToSignup={vi.fn()}
          onPasskeySignIn={vi.fn()}
          onResetEmail={vi.fn()}
          onSetPassword={vi.fn()}
          onSocialSignIn={vi.fn()}
        />
      );
    };

    render(<TestSignInEmailStep />);

    // The hint links to the password-reset email, which admin-only sign-in drops.
    expect(screen.queryByText('betterAuth.signin.socialOnlyHint')).toBeNull();
    expect(screen.queryByText('betterAuth.signin.setPassword')).toBeNull();
    // "Use a different email" is unrelated and stays available.
    expect(screen.getByText('betterAuth.signin.emailSent.changeEmail')).toBeTruthy();
  });

  it('should hide the sign-up entry when only admins may sign in', () => {
    const TestSignInEmailStep = () => {
      const form = useForm<{ email: string }>();

      return (
        <SignInEmailStep
          agreementChecked
          serverConfigInit
          continueWithAgreement={(next) => next()}
          form={form}
          isSocialOnly={false}
          loading={false}
          oAuthSSOProviders={[]}
          passkeyLoading={null}
          setAgreementChecked={vi.fn()}
          showLegacyPasskey={false}
          showPasskey={false}
          socialLoading={null}
          onGoToSignup={vi.fn()}
          onPasskeySignIn={vi.fn()}
          onResetEmail={vi.fn()}
          onSetPassword={vi.fn()}
          onSocialSignIn={vi.fn()}
        />
      );
    };

    render(<TestSignInEmailStep />);

    // Admin-only sign-in has no self-service registration (CUST-019).
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByText('betterAuth.signin.noAccount')).toBeNull();
    expect(screen.queryByText('betterAuth.signin.signupLink')).toBeNull();
  });

  it('should confirm the agreement before social sign-in', async () => {
    let confirmAgreement: (() => Promise<void>) | (() => void) | undefined;
    vi.spyOn(BaseUI, 'confirmModal').mockImplementation(({ onOk }) => {
      confirmAgreement = onOk;
      return { close: vi.fn(), destroy: vi.fn() };
    });
    const onSocialSignIn = vi.fn();

    const TestSignInEmailStep = () => {
      const form = useForm<{ email: string }>();
      const { agreementChecked, continueWithAgreement, setAgreementChecked } = useAuthAgreement();

      return (
        <SignInEmailStep
          disableEmailPassword
          serverConfigInit
          agreementChecked={agreementChecked}
          continueWithAgreement={continueWithAgreement}
          form={form}
          isSocialOnly={false}
          loading={false}
          oAuthSSOProviders={['google']}
          passkeyLoading={null}
          setAgreementChecked={setAgreementChecked}
          showLegacyPasskey={false}
          showPasskey={false}
          socialLoading={null}
          onGoToSignup={vi.fn()}
          onPasskeySignIn={vi.fn()}
          onResetEmail={vi.fn()}
          onSetPassword={vi.fn()}
          onSocialSignIn={onSocialSignIn}
        />
      );
    };

    render(<TestSignInEmailStep />);
    fireEvent.click(screen.getByRole('button', { name: /Google/ }));

    expect(BaseUI.confirmModal).toHaveBeenCalledOnce();
    expect(onSocialSignIn).not.toHaveBeenCalled();

    await act(async () => {
      await confirmAgreement?.();
    });

    expect(onSocialSignIn).toHaveBeenCalledWith('google');
  });
});

describe('SignInPasswordStep', () => {
  it('should not offer password reset when only admins may sign in', () => {
    const TestSignInPasswordStep = () => {
      const form = useForm<{ password: string }>();

      return (
        <SignInPasswordStep
          email="admin@example.com"
          forgotLoading={false}
          form={form}
          loading={false}
          sendError="reset email failed"
          onBackToEmail={vi.fn()}
          onForgotPassword={vi.fn()}
        />
      );
    };

    render(<TestSignInPasswordStep />);

    expect(screen.getByText('betterAuth.signin.passwordStep.title')).toBeTruthy();
    // The fork sends no self-service reset email, so neither the entry nor its
    // failure message is rendered; the way back to the email step stays.
    expect(screen.queryByText('betterAuth.signin.forgotPassword')).toBeNull();
    expect(screen.queryByText('reset email failed')).toBeNull();
    expect(screen.getByText('betterAuth.signin.backToEmail')).toBeTruthy();
  });
});

describe('AuthFooterLinks', () => {
  it('should open its links in new tabs', () => {
    render(<AuthFooterLinks />);

    expectLinksToOpenInNewTabs();
  });
});

describe('useAuthAgreement', () => {
  it('should keep the agreement unchecked when confirmation is cancelled', () => {
    const requestConfirmation = vi.fn();
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(result.current.agreementChecked).toBe(false);
    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).not.toHaveBeenCalled();
  });

  it('should check the agreement and reuse consent after confirmation', () => {
    const requestConfirmation = vi.fn((onConfirm: () => void) => onConfirm());
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(result.current.agreementChecked).toBe(true);

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).toHaveBeenCalledTimes(2);
  });

  it('should skip confirmation when the agreement is checked manually', () => {
    const requestConfirmation = vi.fn();
    const continueAction = vi.fn();
    const { result } = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      result.current.setAgreementChecked(true);
    });

    act(() => {
      result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).not.toHaveBeenCalled();
    expect(continueAction).toHaveBeenCalledOnce();
  });

  it('should skip confirmation on later visits after consent was given once', () => {
    const requestConfirmation = vi.fn((onConfirm: () => void) => onConfirm());
    const continueAction = vi.fn();
    const firstVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      firstVisit.result.current.continueWithAgreement(continueAction);
    });
    firstVisit.unmount();

    // A fresh hook instance simulates the user returning to the sign-in page.
    const secondVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    expect(secondVisit.result.current.agreementChecked).toBe(true);

    act(() => {
      secondVisit.result.current.continueWithAgreement(continueAction);
    });

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(continueAction).toHaveBeenCalledTimes(2);
  });

  it('should forget persisted consent once the agreement is unchecked', () => {
    const requestConfirmation = vi.fn();
    const firstVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    act(() => {
      firstVisit.result.current.setAgreementChecked(true);
    });
    act(() => {
      firstVisit.result.current.setAgreementChecked(false);
    });
    firstVisit.unmount();

    const secondVisit = renderHook(() => useAuthAgreement(requestConfirmation));

    expect(secondVisit.result.current.agreementChecked).toBe(false);
  });
});
