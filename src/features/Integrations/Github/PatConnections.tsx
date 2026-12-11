'use client';

import { Block, Button, confirmModal, createModal, Flexbox, Icon, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  CircleXIcon,
  GitMergeIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  PlusIcon,
} from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { usePermission } from '@/hooks/usePermission';
import { githubPatService } from '@/services/githubPat';
import { integrationActions } from '@/store/integration';
import { densityTokens } from '@/styles/density.stylex';

import GithubPatConnect from './PatConnect';
import { useGithubPat } from './useGithubPat';

const styles = stylex.create({
  card: {
    paddingBlock: 2,
    paddingInline: densityTokens['--lobe-density-card-padding'],
    borderRadius: cssVar.borderRadiusLG,
    backgroundColor: cssVar.colorFillQuaternary,
  },
  dot: {
    display: 'inline-block',
    flexShrink: 0,
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: cssVar.colorSuccess,
  },
  hint: {
    fontSize: 13,
  },
  note: {
    gap: 10,
    alignItems: 'flex-start',
    paddingBlock: 10,
    paddingInline: densityTokens['--lobe-density-card-padding'],
    borderRadius: cssVar.borderRadiusLG,
    backgroundColor: cssVar.colorFillQuaternary,
  },
  noteIcon: {
    flexShrink: 0,
    marginBlockStart: 2,
    color: cssVar.colorTextTertiary,
  },
  row: {
    gap: 12,
    alignItems: 'center',
    paddingBlock: 10,
    borderBottomWidth: { 'default': 0, ':not(:last-child)': 1 },
    borderBottomStyle: 'solid',
    borderBottomColor: cssVar.colorBorderSecondary,
  },
  rowIcon: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    borderRadius: cssVar.borderRadius,
    color: cssVar.colorTextTertiary,
    backgroundColor: cssVar.colorFillTertiary,
  },
});

/** What a Personal access token buys, stated so nobody has to guess a scope. */
const SCOPES = ['repo (Contents · Pull requests)', 'read:user'] as const;

/**
 * The capabilities a webhook would drive. Listed once, so the unconnected page
 * can say what is missing without ever drawing the switch that would suggest
 * it can be turned on here.
 */
const UNAVAILABLE = [
  { icon: GitMergeIcon, key: 'acceptOnMerge' },
  { icon: CircleXIcon, key: 'wakeOnCiFailure' },
  { icon: MessageSquareTextIcon, key: 'wakeOnReview' },
  { icon: GlobeIcon, key: 'comment' },
] as const;

/**
 * The GitHub connector's repository access, over a Personal access token.
 *
 * The counterpart of {@link import('./RepositoryAccess')} for deployments that
 * cannot receive GitHub's callbacks. Three capabilities depend on a webhook
 * reaching this server — accepting a delivery on merge, waking an agent on a
 * failing check or on review feedback, and commenting on the pull request — so
 * they are listed as unavailable with the reason, never rendered as switches
 * that are off. An off-looking switch reads as "turn this on"; there is nothing
 * here to turn on.
 */
const PatConnections = memo(() => {
  const { t } = useTranslation('integration');
  const { allowed: canWrite, reason: blockedReason } = usePermission('create_content');

  const status = useGithubPat();
  const login = status.login;
  const connected = status.connected;

  const openForm = () =>
    createModal({
      content: <GithubPatConnect login={login ?? undefined} />,
      footer: null,
      title: t(connected ? 'github.pat.updateToken' : 'github.pat.modal.title'),
      width: 480,
    });

  const disconnect = () =>
    confirmModal({
      content: t('github.pat.disconnectHint', { login }),
      okButtonProps: { danger: true },
      onOk: async () => {
        await githubPatService.disconnect();
        await integrationActions.refreshGithubPat();
        await integrationActions.refreshGithub();
      },
      title: t('github.pat.disconnect'),
    });

  return (
    <Flexbox gap={12}>
      <Flexbox horizontal align={'center'} gap={16} justify={'space-between'}>
        <Flexbox gap={2} style={{ minWidth: 0 }}>
          <Text strong style={{ fontSize: 16 }}>
            {t('github.repositoryAccess.title')}
          </Text>
          <Text className={stylex.props(styles.hint).className} type="secondary">
            {connected
              ? t('github.pat.descriptionConnected')
              : t('github.pat.descriptionUnconnected')}
          </Text>
        </Flexbox>
        {connected ? (
          <Flexbox horizontal gap={8}>
            <Button disabled={!canWrite} size={'small'} onClick={openForm}>
              {t('github.pat.updateToken')}
            </Button>
            <Button danger disabled={!canWrite} size={'small'} onClick={disconnect}>
              {t('github.pat.disconnect')}
            </Button>
          </Flexbox>
        ) : (
          <Button
            disabled={!canWrite}
            icon={<Icon icon={PlusIcon} />}
            size={'small'}
            title={blockedReason}
            type={'primary'}
            onClick={openForm}
          >
            {t('github.connections.connect')}
          </Button>
        )}
      </Flexbox>

      {connected ? (
        <Block className={stylex.props(styles.card).className} variant={'filled'}>
          <Flexbox horizontal className={stylex.props(styles.row).className}>
            <span className={stylex.props(styles.dot).className} />
            <Flexbox flex={1} gap={1} style={{ minWidth: 0 }}>
              <Text strong>{login}</Text>
              <Text className={stylex.props(styles.hint).className} type="secondary">
                {t('github.pat.identitySummary', {
                  date: status.data?.updatedAt
                    ? new Date(status.data.updatedAt).toLocaleDateString()
                    : '',
                  scopes: SCOPES.join(' · '),
                })}
              </Text>
            </Flexbox>
          </Flexbox>
        </Block>
      ) : (
        <>
          <Flexbox horizontal className={stylex.props(styles.note).className}>
            <Icon
              className={stylex.props(styles.noteIcon).className}
              icon={InfoIcon}
              size={{ size: '1em' }}
            />
            <Text className={stylex.props(styles.hint).className} type="secondary">
              {t('github.pat.notConfigured')}
            </Text>
          </Flexbox>
          <Flexbox horizontal className={stylex.props(styles.note).className}>
            <Icon
              className={stylex.props(styles.noteIcon).className}
              icon={InfoIcon}
              size={{ size: '1em' }}
            />
            <Text className={stylex.props(styles.hint).className} type="secondary">
              {t('github.pat.empty')}
            </Text>
          </Flexbox>
        </>
      )}

      {/* Connected: one line saying what this deployment still cannot do.
          Not the row list below — a connected page must not read as a set of
          controls that were turned off. */}
      {connected ? (
        <Flexbox horizontal className={stylex.props(styles.note).className}>
          <Icon
            className={stylex.props(styles.noteIcon).className}
            icon={InfoIcon}
            size={{ size: '1em' }}
          />
          <Text className={stylex.props(styles.hint).className} type="secondary">
            {t('github.pat.appMissingNote')}
          </Text>
        </Flexbox>
      ) : (
        <Flexbox gap={10}>
          <Flexbox gap={2}>
            <Text strong style={{ fontSize: 14 }}>
              {t('github.pat.unsupported.title')}
            </Text>
            <Text className={stylex.props(styles.hint).className} type="secondary">
              {t('github.pat.unsupported.description')}
            </Text>
          </Flexbox>
          <Block className={stylex.props(styles.card).className} variant={'filled'}>
            {UNAVAILABLE.map(({ icon, key }) => (
              <Flexbox horizontal className={stylex.props(styles.row).className} key={key}>
                <span className={stylex.props(styles.rowIcon).className}>
                  <Icon icon={icon} size={{ size: '1em' }} />
                </span>
                <Flexbox flex={1} gap={1} style={{ minWidth: 0 }}>
                  <Text strong style={{ fontSize: 13 }}>
                    {t(`github.pat.unsupported.${key}.title`)}
                  </Text>
                  <Text style={{ fontSize: 12 }} type="secondary">
                    {t(`github.pat.unsupported.${key}.description`)}
                  </Text>
                </Flexbox>
                <Text style={{ fontSize: 12 }} type="warning">
                  {t('github.pat.unsupported.badge')}
                </Text>
              </Flexbox>
            ))}
          </Block>
        </Flexbox>
      )}
    </Flexbox>
  );
});

PatConnections.displayName = 'GithubPatConnections';

export default PatConnections;
