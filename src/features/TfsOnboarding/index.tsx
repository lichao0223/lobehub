'use client';

import { SendButton } from '@lobehub/editor/react';
import { Button, cssVar, Flexbox, Icon, Input, InputPassword, Text } from '@lobehub/ui';
import { UserIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';

import Loading from '@/components/Loading/BrandTextLoading';
import LobeMessage from '@/features/Onboarding/components/LobeMessage';
import OnboardingContainer from '@/features/Onboarding/Layout';
import { useTfsConnection } from '@/features/Tfs/useTfsConnection';
import { useUserStore } from '@/store/user';
import { onboardingSelectors } from '@/store/user/selectors';
import { resolvePostOnboardingTargetUrl } from '@/utils/onboardingRedirect';

import { useTfsOnboarding } from './useTfsOnboarding';

/**
 * CUST-019 — the fork's single page that replaces upstream's multi-step account
 * onboarding. `@/features/Onboarding/**` stays untouched so upstream merges stay
 * mechanical; only the `/onboarding` entry points here.
 */
const TfsOnboardingPage = memo(() => {
  const { t } = useTranslation('onboarding');
  const { t: tTfs } = useTranslation('integration');

  const isUserStateInit = useUserStore((s) => s.isUserStateInit);
  const needsOnboarding = useUserStore(onboardingSelectors.needsOnboarding);
  const { connection, error: statusError, isHydrated } = useTfsConnection();
  const {
    busy,
    canSubmit,
    error,
    handleNext,
    handleSkip,
    password,
    setPassword,
    setUsername,
    username,
  } = useTfsOnboarding();

  if (!isUserStateInit) return <Loading debugId="TfsOnboarding/userState" />;
  // Re-entering after finishing (bookmark, back button) belongs in the app.
  if (!needsOnboarding) return <Navigate replace to={resolvePostOnboardingTargetUrl()} />;

  const configured = connection?.configured;

  return (
    <OnboardingContainer>
      <Flexbox gap={24} style={{ maxWidth: 600, width: '100%' }}>
        <LobeMessage sentences={[t('tfs.title'), t('tfs.title2')]} />
        <Text type={'secondary'}>{t('tfs.subtitle')}</Text>

        {!configured && !!statusError && <Text type={'danger'}>{t('tfs.failed')}</Text>}
        {!configured && !statusError && !isHydrated && <Text>{tTfs('tfs.loading')}</Text>}
        {isHydrated && configured === false && (
          <Text type={'warning'}>{t('tfs.notConfigured')}</Text>
        )}

        {configured && (
          <Flexbox gap={12}>
            {connection?.identity && (
              <Text type={'secondary'}>{t('tfs.bound', { login: connection.identity.login })}</Text>
            )}
            <Input
              aria-label={tTfs('tfs.username')}
              autoComplete={'username'}
              disabled={busy}
              placeholder={tTfs('tfs.username')}
              prefix={<Icon color={cssVar.colorTextDescription} icon={UserIcon} />}
              size={'large'}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <InputPassword
              aria-label={tTfs('tfs.secret')}
              autoComplete={'current-password'}
              disabled={busy}
              placeholder={tTfs('tfs.secret')}
              size={'large'}
              value={password}
              suffix={
                <SendButton
                  aria-label={t('tfs.next')}
                  disabled={!canSubmit}
                  type={'primary'}
                  onClick={() => void handleNext()}
                />
              }
              onChange={(e) => setPassword(e.target.value)}
              onPressEnter={() => void handleNext()}
            />
            {error && <Text type={'danger'}>{error}</Text>}
          </Flexbox>
        )}

        <Flexbox horizontal justify={'space-between'}>
          <Button disabled={busy} variant={'ghost'} onClick={() => void handleSkip()}>
            {t('tfs.skip')}
          </Button>
        </Flexbox>
      </Flexbox>
    </OnboardingContainer>
  );
});

TfsOnboardingPage.displayName = 'TfsOnboardingPage';

export default TfsOnboardingPage;
