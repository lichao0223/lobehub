'use client';

import { ActionIcon, Flexbox } from '@lobehub/ui';
import { ChatHeader } from '@lobehub/ui/mobile';
import { MessageSquarePlus } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { ProductLogo } from '@/components/Branding';
import { MOBILE_HEADER_ICON_SIZE } from '@/const/layoutTokens';
import { useFeatureGateEnabled } from '@/features/AdminConsole/FeatureGates/useFeatureGates';
import UserAvatar from '@/features/User/UserAvatar';
import { mobileHeaderSticky } from '@/styles/mobileHeader';

import { useCreateAgent } from '../useCreateAgent';
import { styles } from './SessionHeader/style';

const Header = memo(() => {
  const { t } = useTranslation('chat');
  const { allowed, create, loading, reason } = useCreateAgent();
  const createAgentEnabled = useFeatureGateEnabled('createAgent');
  const navigate = useNavigate();

  return (
    <ChatHeader
      style={mobileHeaderSticky}
      left={
        <Flexbox horizontal align={'center'} className={styles.leftContainer} gap={8}>
          <UserAvatar size={32} onClick={() => navigate('/me')} />
          <ProductLogo type={'text'} />
        </Flexbox>
      }
      right={
        // Closed `createAgent` gate hides the "+" instead of disabling it (CUST-030).
        createAgentEnabled ? (
          <ActionIcon
            aria-description={reason}
            aria-label={t('newAgent')}
            disabled={!allowed || loading}
            icon={MessageSquarePlus}
            loading={loading}
            size={MOBILE_HEADER_ICON_SIZE}
            title={reason ?? t('newAgent')}
            onClick={() => create()}
          />
        ) : null
      }
    />
  );
});

export default Header;
