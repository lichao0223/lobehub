/**
 * @vitest-environment happy-dom
 *
 * The connector page without a GitHub App: the token path replaces the App
 * blocks, and the webhook-dependent capabilities are listed as unavailable
 * rather than drawn as switches.
 */
import type * as LobeUi from '@lobehub/ui';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PatConnections from './PatConnections';

const mocks = vi.hoisted(() => ({
  createModal: vi.fn(),
  disconnect: vi.fn(),
  onConfirm: vi.fn(),
  refreshGithub: vi.fn(),
  refreshGithubPat: vi.fn(),
  status: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof LobeUi>();
  return {
    ...actual,
    confirmModal: (config: { onOk: () => Promise<void> }) => {
      mocks.onConfirm.mockImplementation(config.onOk);
    },
    createModal: (config: unknown) => mocks.createModal(config),
  };
});

vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ allowed: true, reason: undefined }),
}));

vi.mock('@/services/githubPat', () => ({
  githubPatService: { connect: vi.fn(), disconnect: mocks.disconnect, status: mocks.status },
}));

vi.mock('@/store/integration', () => ({
  integrationActions: {
    refreshGithub: mocks.refreshGithub,
    refreshGithubPat: mocks.refreshGithubPat,
    useFetchGithubPat: () => ({ error: undefined }),
  },
  integrationSelectors: {
    githubPat: (state: { githubPatMap: Record<string, unknown> }) => state.githubPatMap.github,
  },
  // The hook under test reads the store; the test drives it through this value.
  useIntegrationStore: (selector: (state: unknown) => unknown) =>
    selector({ githubPatMap: { github: mocks.status() } }),
}));

afterEach(() => {
  cleanup();
});

describe('PatConnections without a connected account', () => {
  beforeEach(() => {
    mocks.status.mockReturnValue({ connected: false, login: null, updatedAt: null });
    mocks.createModal.mockReset();
  });

  it('says the deployment has no App and that a token works instead', async () => {
    mocks.status.mockReturnValue({ connected: false, login: null, updatedAt: null });
    render(<PatConnections />);

    await waitFor(() => expect(screen.getByText('github.pat.notConfigured')).toBeInTheDocument());
    expect(screen.getByText('github.pat.empty')).toBeInTheDocument();
  });

  it('offers a connect entry that opens the token form', async () => {
    mocks.status.mockReturnValue({ connected: false, login: null, updatedAt: null });
    render(<PatConnections />);

    const connect = await screen.findByRole('button', { name: 'github.connections.connect' });
    expect(connect).not.toBeDisabled();
    fireEvent.click(connect);

    expect(mocks.createModal).toHaveBeenCalledWith(
      expect.objectContaining({ footer: null, width: 480 }),
    );
  });

  it('never draws a switch for a capability that needs a webhook', async () => {
    mocks.status.mockReturnValue({ connected: false, login: null, updatedAt: null });
    render(<PatConnections />);

    await screen.findByText('github.pat.unsupported.title');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getAllByText('github.pat.unsupported.badge')).toHaveLength(4);
  });
});

describe('PatConnections with a connected account', () => {
  beforeEach(() => {
    mocks.status.mockReturnValue({
      connected: true,
      login: 'octocat',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });
    mocks.createModal.mockReset();
    mocks.disconnect.mockReset();
    mocks.refreshGithub.mockReset();
    mocks.refreshGithubPat.mockReset();
  });

  it('shows the login and the granted scopes, with update and disconnect', async () => {
    render(<PatConnections />);

    expect(await screen.findByText('octocat')).toBeInTheDocument();
    expect(screen.getByText('github.pat.updateToken')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'github.pat.disconnect' })).toBeInTheDocument();
    // The App's automation block is gone: no switch can claim a webhook works.
    expect(screen.queryByText('github.pat.unsupported.title')).toBeNull();
  });

  it('disconnects and re-reads the status', async () => {
    render(<PatConnections />);
    await screen.findByText('octocat');

    fireEvent.click(screen.getByRole('button', { name: 'github.pat.disconnect' }));
    await mocks.onConfirm();

    expect(mocks.disconnect).toHaveBeenCalled();
    expect(mocks.refreshGithubPat).toHaveBeenCalled();
    expect(mocks.refreshGithub).toHaveBeenCalled();
  });
});
