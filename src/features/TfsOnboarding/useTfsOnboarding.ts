'use client';

import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { tfsService } from '@/services/tfs';
import { tfsActions } from '@/store/tfs/action';
import { useUserStore } from '@/store/user';
import { resolvePostOnboardingTargetUrl } from '@/utils/onboardingRedirect';

/**
 * The fork's single-step account onboarding: bind the personal TFS account or
 * skip.
 *
 * 「下一步」really connects: `tfsService.connect` goes through the server to
 * TFS `_apis/connectionData`, so a wrong password is rejected here instead of
 * being stored and failing later. Only a verified bind finishes onboarding.
 */
export const useTfsOnboarding = () => {
  const navigate = useNavigate();
  const finishOnboarding = useUserStore((s) => s.finishOnboarding);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pendingRef = useRef(false);

  const finish = useCallback(async () => {
    await finishOnboarding();
    navigate(resolvePostOnboardingTargetUrl());
  }, [finishOnboarding, navigate]);

  const canSubmit = !busy && !!username.trim() && !!password;

  const handleNext = useCallback(async () => {
    if (pendingRef.current || !username.trim() || !password) return;
    pendingRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await tfsService.connect({ authType: 'ntlm', secret: password, username: username.trim() });
      setPassword('');
      await tfsActions.refresh({ kind: 'status' });
      await finish();
    } catch (cause) {
      // The service already translated the TFS code into readable copy.
      setError(cause instanceof Error ? cause.message : String(cause));
      pendingRef.current = false;
    } finally {
      setBusy(false);
    }
  }, [finish, password, username]);

  const handleSkip = useCallback(async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBusy(true);
    try {
      await finish();
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  }, [finish]);

  return {
    busy,
    canSubmit,
    error,
    handleNext,
    handleSkip,
    password,
    setPassword,
    setUsername,
    username,
  };
};
