'use client';

import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import AsyncError from '@/components/AsyncError';

import { MessengerPushSection } from './MessengerPush';
import {
  DetailLayout,
  IntegrationDetailSkeleton,
  styles,
  useLinkActions,
  useMessengerData,
  UserAgentConnection,
} from './shared';

interface YufengDetailProps {
  name: string;
  onBack?: () => void;
}

// Yufeng IM is a deployment-level system bot: linking starts from the bot's
// /start reply (the verify-im link), there is no web install or bot deep link.
const YufengDetail = memo<YufengDetailProps>(({ name, onBack }) => {
  const { t } = useTranslation('messenger');

  const data = useMessengerData('yufeng');
  const { handleSetActive, handleUnlink } = useLinkActions({ name, platform: 'yufeng' });

  if (data.error && data.isInitialLoading)
    return <AsyncError error={data.error} variant={'block'} onRetry={data.mutate} />;
  if (data.isInitialLoading)
    return <IntegrationDetailSkeleton withNestedContent platform={'yufeng'} />;

  const { links } = data;
  const hasLinks = links.length > 0;
  const link = links[0];

  return (
    <DetailLayout
      extraSections={hasLinks ? <MessengerPushSection name={name} platform="yufeng" /> : undefined}
      hasConnections={hasLinks}
      headerAction={null}
      name={name}
      platform="yufeng"
      onBack={onBack}
    >
      {link ? (
        <UserAgentConnection
          link={link}
          onSetActive={(agentId) => handleSetActive('', agentId)}
          onUnlink={() => handleUnlink('')}
        />
      ) : (
        <div className={styles.emptyRow}>{t('messenger.detail.connections.empty')}</div>
      )}
    </DetailLayout>
  );
});

YufengDetail.displayName = 'MessengerYufengDetail';

export default YufengDetail;
