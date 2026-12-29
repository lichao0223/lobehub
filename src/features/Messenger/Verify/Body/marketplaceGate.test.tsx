/**
 * @vitest-environment happy-dom
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MessengerPlatform } from '../../constants';
import DiscordBody from './Discord';
import SlackBody from './Slack';
import TelegramBody from './Telegram';
import YufengBody from './Yufeng';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

const confirmCardMock = vi.fn();

// The two cards own their own layout; these bodies only decide what they hand
// them — in particular whether the rebind notice can link out.
vi.mock('./shared', () => ({
  ConfirmCard: (props: unknown) => {
    confirmCardMock(props);
    return null;
  },
  SuccessCard: () => null,
}));
vi.mock('../../constants', () => ({
  buildDiscordOpenBotUrl: () => 'https://discord.com/bot',
  buildSlackOpenBotUrl: () => 'https://slack.com/bot',
  buildTelegramBotUrl: () => 'https://t.me/bot',
}));
vi.mock('./singleAccountState', () => ({
  isSingleAccountRebindBlocked: () => true,
  shouldShowSingleAccountSuccess: () => false,
}));

/** Every platform offers the same "disconnect the old account in the marketplace" remedy. */
const BODIES: [MessengerPlatform, typeof TelegramBody, string | undefined][] = [
  ['telegram', TelegramBody, '/marketplace/app/telegram'],
  ['discord', DiscordBody, '/marketplace/app/discord'],
  ['slack', SlackBody, '/marketplace/app/slack'],
  // Yufeng has no Marketplace app page, so its notice never carries a CTA.
  ['yufeng', YufengBody, undefined],
];

const renderBlockedRebind = (Body: typeof TelegramBody, platform: MessengerPlatform) =>
  render(
    <Body
      existingLink={{ platform, platformUserId: `${platform}-old`, platformUsername: '@old' }}
      lobeAccount="me@example.com"
      randomId="r"
      signInUrl="/sign-in"
      tokenData={{ platform, platformUserId: `${platform}-new` }}
    />,
  );

const lastNotice = () =>
  (confirmCardMock.mock.calls.at(-1)?.[0] as { blockingNotice?: { ctaHref?: string } })
    .blockingNotice;

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
  confirmCardMock.mockClear();
});

describe.each(BODIES)('%s verify body rebind notice', (platform, Body, marketplaceHref) => {
  it('sends the user to the bot marketplace page when the gate is open', () => {
    renderBlockedRebind(Body, platform);

    expect(lastNotice()?.ctaHref).toBe(marketplaceHref);
  });

  // Disconnecting the old account happens on that marketplace page; with the
  // gate closed the notice keeps its explanation and loses the destination.
  it('keeps the explanation and drops the destination when the gate is closed', () => {
    featureGatesMock.marketplace = false;

    renderBlockedRebind(Body, platform);

    expect(lastNotice()).toMatchObject({
      ctaHref: undefined,
      description: 'verify.confirm.relink.disconnectInMarketplace',
      title: 'verify.confirm.relink.title',
    });
  });
});
