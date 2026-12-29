/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmCard, SuccessCard } from './shared';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

// Both cards paint brand icons and read messenger stores; neither participates
// in the CTA under test.
vi.mock('@/components/Branding', () => ({ ProductLogo: () => null }));
vi.mock('@/services/messenger', () => ({ messengerService: { confirmLink: vi.fn() } }));
vi.mock('@/store/messenger', () => ({
  messengerActions: { useFetchBindingAgents: vi.fn(), useFetchBindingScopes: vi.fn() },
  messengerSelectors: {
    bindingAgents: () => () => [],
    bindingScopes: () => [],
    isBindingAgentsConfirmed: () => () => true,
  },
  useMessengerStore: (selector: () => unknown) => selector(),
}));
vi.mock('@/store/serverConfig', () => ({
  serverConfigSelectors: { enableBusinessFeatures: () => false },
  useServerConfigStore: () => false,
}));
vi.mock('@/store/user', () => ({ useUserStore: () => undefined }));
vi.mock('@/store/user/selectors', () => ({
  userProfileSelectors: { displayUserName: () => '', fullName: () => '' },
}));
vi.mock('../../AgentSelect', () => ({ default: () => null }));
vi.mock('../../constants', () => ({ PlatformBrandIcon: () => null }));
vi.mock('../../i18n', () => ({ getMessengerErrorMessage: () => '' }));
vi.mock('../../scopeOptions', () => ({
  buildMessengerScopeOptions: () => [],
  PERSONAL_SCOPE: 'personal',
  resolvePersonalScopeLabel: ({ fallbackLabel }: { fallbackLabel: string }) => fallbackLabel,
}));
vi.mock('./defaultAgent', () => ({ resolveDefaultAgentId: () => undefined }));

// `@lobehub/ui`'s Button renders a native button in this suite (see
// tests/setup.ts), so a CTA is read by its label and its `href` attribute.
const ctaHref = (label: string) => screen.getByText(label).getAttribute('href');

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
});

describe('Messenger verify success card', () => {
  it('offers the marketplace app CTA when the gate is open', () => {
    render(<SuccessCard platform="telegram" platformLabel="Telegram" />);

    expect(ctaHref('verify.success.backToLobeHub')).toContain('/marketplace');
  });

  // The secondary CTA opens the bot's marketplace page, so a closed gate drops
  // it and keeps any bot deep link the platform can offer (CUST-030).
  it('keeps the bot deep link but drops the marketplace CTA when the gate is closed', () => {
    featureGatesMock.marketplace = false;

    render(
      <SuccessCard openBotUrl="https://t.me/bot" platform="telegram" platformLabel="Telegram" />,
    );

    expect(ctaHref('verify.success.openBot')).toBe('https://t.me/bot');
    expect(screen.queryByText('verify.success.backToLobeHub')).toBeNull();
  });

  // Yufeng has no Marketplace app page, so that CTA stays hidden even with the
  // gate open.
  it('hides the marketplace CTA for a platform without a marketplace app', () => {
    render(<SuccessCard platform="yufeng" platformLabel="Yufeng" showMarketplace={false} />);

    expect(screen.queryByText('verify.success.backToLobeHub')).toBeNull();
  });
});

describe('Messenger verify confirm card', () => {
  it('keeps the blocking notice CTA when it has a destination', () => {
    render(
      <ConfirmCard
        infoRows={[]}
        platform="telegram"
        randomId="r"
        blockingNotice={{
          ctaHref: '/marketplace/app/telegram',
          ctaLabel: 'verify.confirm.relink.openApp',
          description: 'verify.confirm.relink.disconnectInMarketplace',
          title: 'verify.confirm.relink.title',
        }}
        onSuccess={vi.fn()}
      />,
    );

    expect(ctaHref('verify.confirm.relink.openApp')).toBe('/marketplace/app/telegram');
  });

  // The rebind notice carries no href once the marketplace gate is closed; the
  // explanation still tells the user what to do, the CTA has nowhere to go.
  it('renders a blocking notice without a CTA when it has no destination', () => {
    render(
      <ConfirmCard
        infoRows={[]}
        platform="telegram"
        randomId="r"
        blockingNotice={{
          ctaLabel: 'verify.confirm.relink.openApp',
          description: 'verify.confirm.relink.disconnectInMarketplace',
          title: 'verify.confirm.relink.title',
        }}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByText('verify.confirm.relink.title')).toBeInTheDocument();
    expect(screen.getByText('verify.confirm.relink.disconnectInMarketplace')).toBeInTheDocument();
    expect(screen.queryByText('verify.confirm.relink.openApp')).toBeNull();
  });
});
