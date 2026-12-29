'use client';

import { Button, QRCode, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';

import { messengerKeys } from '@/libs/swr/keys';
import { messengerService } from '@/services/messenger';
import { messengerActions, messengerSelectors, useMessengerStore } from '@/store/messenger';

import { buildTelegramBotUrl, type MessengerPlatform } from '../constants';

const POLL_INTERVAL_MS = 2_000;

const styles = stylex.create({
  qrWrap: {
    alignItems: 'center',
    display: 'flex',
    justifyContent: 'center',
    padding: cssVar.padding,
    position: 'relative',
  },
});

interface WebPendingGuideProps {
  platform: MessengerPlatform;
  randomId: string;
}

/**
 * Guide state for a web-initiated bind: the token exists but still carries the
 * `web-pending` placeholder identity — the user has not reached the bot yet.
 * Show the bot deep link as QR + button and poll the peek endpoint; as soon as
 * the bot's `/start` overwrites the payload with the real IM identity, the
 * parent page re-renders into the normal confirm flow (this component's poll
 * simply unmounts with it).
 */
const WebPendingGuide = memo<WebPendingGuideProps>(({ platform, randomId }) => {
  const { t } = useTranslation('messenger');

  // Poll the public peek; the payload flips from `web-pending:*` to the real
  // platform identity the moment the user's `/start` reaches the bot.
  useSWR(
    randomId ? messengerKeys.peek(randomId) : null,
    () => messengerService.peekLinkToken(randomId),
    { refreshInterval: POLL_INTERVAL_MS },
  );

  // Telegram pipeline only in this fork (see the settings channel card).
  messengerActions.useFetchPlatforms();
  const platforms = useMessengerStore(messengerSelectors.platforms);
  const platformMeta = platforms?.find((p) => p.id === platform);
  const botUsername = platform === 'telegram' ? platformMeta?.botUsername : undefined;

  const deepLink = botUsername ? buildTelegramBotUrl(botUsername) : undefined;

  return (
    <>
      <Text style={{ textAlign: 'center', whiteSpace: 'pre-line' }}>
        {platform === 'yufeng'
          ? // Yufeng has no QR/deep link: only tell the user to /start the bot.
            t('verify.webPending.guideBotOnly', { platform: platformMeta?.name ?? 'Yufeng' })
          : t('verify.webPending.guide')}
      </Text>
      {deepLink ? (
        <div {...stylex.props(styles.qrWrap)}>
          <QRCode bordered={false} size={200} value={deepLink} />
        </div>
      ) : null}
      {deepLink ? (
        <Button block href={deepLink} size="large" target="_blank" variant="primary">
          {t('verify.webPending.openBot')}
        </Button>
      ) : null}
    </>
  );
});

WebPendingGuide.displayName = 'WebPendingGuide';

export default WebPendingGuide;
