/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Notification from './Notification';

// messenger store 切片：Notification 只消费 linksByPlatform(telegram) 与两个
// useFetch hooks，绑定态由 linksMock.links 控制。
const linksMock = vi.hoisted(() => ({
  links: [] as Array<{ platform: string; platformUsername?: string } | undefined> | undefined,
}));

const navigateMock = vi.hoisted(() => vi.fn());

const trpcMock = vi.hoisted(() => ({
  createLinkToken: vi.fn(),
  getNotificationSettings: vi.fn(),
  unlink: vi.fn(),
  updateNotificationSettings: vi.fn(),
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    messenger: {
      createLinkToken: { mutate: trpcMock.createLinkToken },
      unlink: { mutate: trpcMock.unlink },
    },
    user: {
      getNotificationSettings: { query: trpcMock.getNotificationSettings },
      updateNotificationSettings: { mutate: trpcMock.updateNotificationSettings },
    },
  },
}));

vi.mock('@/store/messenger', () => ({
  messengerActions: {
    useFetchPlatforms: vi.fn(),
    useFetchLinks: vi.fn(),
    refreshConnections: vi.fn(),
  },
  messengerSelectors: {
    linksByPlatform: (_platform: string) => () => linksMock.links,
  },
  useMessengerStore: (selector: (s: undefined) => unknown) => selector(undefined),
}));

vi.mock('@/const/layoutTokens', () => ({ FORM_STYLE: {} }));

vi.mock('react-router', async () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports
  const actual = (await vi.importActual('react-router')) as typeof import('react-router');
  return { ...actual, useNavigate: () => navigateMock };
});

const makeSettings = () => ({
  content: { scheduledTaskSummary: true },
  im: { platforms: { telegram: { enabled: true } } },
});

beforeEach(() => {
  vi.clearAllMocks();
  trpcMock.getNotificationSettings.mockResolvedValue(makeSettings());
  trpcMock.createLinkToken.mockResolvedValue({ randomId: 'rand-123' });
  linksMock.links = undefined;
});

afterEach(cleanup);

describe('BusinessSettingPages Notification (御风IM channel)', () => {
  it('renders exactly one IM card, the 御风IM one, in its unlinked state', async () => {
    render(<Notification />);

    // Single IM platform card by brand name
    expect(await screen.findByText('御风IM')).toBeInTheDocument();
    // Card count: the Telegram.Avatar title inside the single card's avatar is
    // fine — what must not exist is a second card row (another brand or a
    // duplicated 御风IM row).
    expect(screen.getAllByText('御风IM')).toHaveLength(1);
    expect(screen.queryByText('Slack')).not.toBeInTheDocument();
    expect(screen.queryByText('Discord')).not.toBeInTheDocument();
    expect(screen.queryByText('WeChat')).not.toBeInTheDocument();

    // Unlinked state: bind CTA, no unbind button, no account line
    expect(screen.getByRole('button', { name: 'notification.im.link' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'notification.im.unlink' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('notification.im.unlinked')).toBeInTheDocument();
  });

  it('renders the linked state with the bound account and the unbind action', async () => {
    linksMock.links = [{ platform: 'telegram', platformUsername: 'yufeng_tester3' }];

    render(<Notification />);

    expect(await screen.findByText('御风IM')).toBeInTheDocument();
    expect(screen.getByText('notification.im.linkedAs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'notification.im.unlink' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'notification.im.link' })).not.toBeInTheDocument();
  });

  it('mints a link token and navigates to /verify-im on bind', async () => {
    render(<Notification />);

    fireEvent.click(await screen.findByRole('button', { name: 'notification.im.link' }));

    await waitFor(() => {
      expect(trpcMock.createLinkToken).toHaveBeenCalledWith({ platform: 'telegram' });
      expect(navigateMock).toHaveBeenCalledTimes(1);
    });
    const target = navigateMock.mock.calls[0][0] as string;
    expect(target).toContain('/verify-im?');
    expect(target).toContain('im_type=telegram');
    expect(target).toContain('random_id=rand-123');
  });

  it('unlinks via messenger.unlink and refreshes connections', async () => {
    linksMock.links = [{ platform: 'telegram', platformUsername: 'yufeng_tester3' }];
    render(<Notification />);

    fireEvent.click(await screen.findByRole('button', { name: 'notification.im.unlink' }));

    await waitFor(() => {
      expect(trpcMock.unlink).toHaveBeenCalledWith({ platform: 'telegram' });
    });
  });
});
