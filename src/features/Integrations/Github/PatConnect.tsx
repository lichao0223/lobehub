'use client';

import { Button, Flexbox, Icon, InputPassword, Text, useModalContext } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { githubPatService } from '@/services/githubPat';
import { integrationActions } from '@/store/integration';

const styles = stylex.create({
  errorIcon: {
    flexShrink: 0,
    color: cssVar.colorError,
  },
  generate: {
    fontSize: 12,
  },
  hint: {
    fontSize: 12,
  },
});

/** Where a token is generated, opened in a new tab so the modal keeps its state. */
const TOKEN_URL = 'https://github.com/settings/tokens';

/**
 * The 401/422 the server reports when GitHub refuses a token, mapped to the
 * sentence the person can act on. Every other failure gets the generic line —
 * an unreadable reason is still better than a raw "request failed".
 */
const REASON_KEY = {
  GITHUB_PAT_IDENTITY_TAKEN: 'github.pat.error.identityTaken',
  GITHUB_PAT_INVALID: 'github.pat.error.invalid',
  GITHUB_PAT_UNREACHABLE: 'github.pat.error.unreachable',
} as const;

type PatErrorKey = (typeof REASON_KEY)[keyof typeof REASON_KEY] | 'github.pat.error.generic';

/**
 * The token form, in the 480-wide dialog the TFS connection uses.
 *
 * A rejected token leaves the dialog exactly as it was — open, with the value
 * still in the field — because the usual cause is a truncated paste, and
 * retyping 40 characters to fix the last four is the one thing that would
 * make this form worse than `git config`. The reason goes under the field, at
 * the place the person is looking.
 */
const GithubPatConnect = ({ login }: { login?: string }) => {
  const { t } = useTranslation('integration');
  const { close, setCanDismissByClickOutside } = useModalContext();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<PatErrorKey>();

  const connect = async () => {
    setBusy(true);
    setErrorKey(undefined);
    setCanDismissByClickOutside(false);
    try {
      await githubPatService.connect(token.trim());
      // Never leave the secret in component state after it has been stored.
      setToken('');
      await integrationActions.refreshGithubPat();
      await integrationActions.refreshGithub();
      close();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.trim() : '';
      setErrorKey(
        (REASON_KEY as Record<string, PatErrorKey>)[message] ?? 'github.pat.error.generic',
      );
    } finally {
      setBusy(false);
      setCanDismissByClickOutside(true);
    }
  };

  return (
    <Flexbox gap={16} padding={16}>
      <Text type="secondary">{t('github.pat.modal.hint')}</Text>
      {login && <Text type="secondary">{t('github.pat.modal.updateHint', { login })}</Text>}
      <Flexbox gap={8}>
        <Text strong>{t('github.pat.modal.tokenLabel')}</Text>
        <InputPassword
          aria-label={t('github.pat.modal.tokenLabel')}
          autoComplete="new-password"
          placeholder={'ghp_… / github_pat_…'}
          value={token}
          onChange={(event) => setToken(event.target.value)}
          onPressEnter={() => {
            if (token.trim() && !busy) void connect();
          }}
        />
        <Flexbox horizontal align={'flex-start'} gap={6}>
          <Text {...stylex.props(styles.hint)} type="secondary">
            {t('github.pat.modal.generateHint')}
          </Text>
          <a {...stylex.props(styles.generate)} href={TOKEN_URL} rel="noreferrer" target="_blank">
            {t('github.pat.modal.generate')}
          </a>
        </Flexbox>
        {errorKey && (
          <Flexbox horizontal align={'flex-start'} gap={6} role={'alert'}>
            <Icon
              className={stylex.props(styles.errorIcon).className}
              icon={TriangleAlertIcon}
              size={{ size: '1em' }}
            />
            <Text style={{ fontSize: 12 }} type={'danger'}>
              {t(errorKey)}
            </Text>
          </Flexbox>
        )}
      </Flexbox>
      <Flexbox gap={4}>
        <Text strong style={{ fontSize: 13 }}>
          {t('github.pat.modal.scopesTitle')}
        </Text>
        <Text {...stylex.props(styles.hint)} type="secondary">
          {t('github.pat.modal.scopes')}
        </Text>
        <Text {...stylex.props(styles.hint)} type="secondary">
          {t('github.pat.modal.scopesTip')}
        </Text>
      </Flexbox>
      <Flexbox horizontal gap={8} justify="flex-end">
        <Button disabled={busy} onClick={close}>
          {t('github.pat.cancel')}
        </Button>
        <Button
          disabled={!token.trim()}
          loading={busy}
          type="primary"
          onClick={() => void connect()}
        >
          {t('github.pat.connect')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
};

GithubPatConnect.displayName = 'GithubPatConnect';

export default GithubPatConnect;
