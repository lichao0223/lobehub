/**
 * @vitest-environment happy-dom
 *
 * The GitHub connector page on a deployment with no GitHub App: the App's
 * blocks — install flow, installations, automation switches — are replaced by
 * the token path, not shown disabled.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import RepositoryAccess from './RepositoryAccess';

const mocks = vi.hoisted(() => ({
  integration: {
    config: undefined as unknown,
    error: undefined as unknown,
    isInitialLoading: false,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => null,
}));
vi.mock('@/business/client/hooks/useActiveWorkspaceSlug', () => ({
  useActiveWorkspaceSlug: () => null,
}));
vi.mock('@/hooks/useAppOrigin', () => ({ useAppOrigin: () => 'http://localhost:3210' }));
vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ allowed: true, reason: undefined }),
}));

vi.mock('../useGithubIntegration', () => ({
  useGithubIntegration: () => ({
    config: mocks.integration.config,
    enabled: false,
    error: mocks.integration.error,
    identity: null,
    installations: [],
    isInitialLoading: mocks.integration.isInitialLoading,
    mutate: vi.fn(),
  }),
}));

vi.mock('./useGithubInstallResult', () => ({ useGithubInstallResult: vi.fn() }));

// Both halves the App path renders; asserting they are *not* mounted is the
// point of the branch under test.
vi.mock('./Automation', () => ({
  default: () => <div data-testid={'github-automation'} />,
}));
vi.mock('./Connections', () => ({
  default: () => <div data-testid={'github-connections'} />,
}));
vi.mock('./PatConnections', () => ({
  default: () => <div data-testid={'github-pat'} />,
}));

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mocks.integration.error = undefined;
  mocks.integration.isInitialLoading = false;
});

describe('RepositoryAccess', () => {
  it('renders the token path, and no App block, without a GitHub App', () => {
    mocks.integration.config = { enabled: false, installPath: '/api/webhooks/github/install' };
    render(<RepositoryAccess />);

    expect(screen.getByTestId('github-pat')).toBeInTheDocument();
    // The automation block is webhook-only: showing it would fake a switch.
    expect(screen.queryByTestId('github-automation')).toBeNull();
    expect(screen.queryByTestId('github-connections')).toBeNull();
  });

  it('keeps the App path when the deployment runs one', () => {
    mocks.integration.config = { appSlug: 'lobehub', enabled: true, installPath: '/install' };
    render(<RepositoryAccess />);

    expect(screen.getByTestId('github-connections')).toBeInTheDocument();
    expect(screen.getByTestId('github-automation')).toBeInTheDocument();
    expect(screen.queryByTestId('github-pat')).toBeNull();
  });

  it('does not choose a path before the first answer arrives', () => {
    // Picking early would flash the token form at a deployment that does have
    // an App, or the install button at one that does not.
    mocks.integration.config = undefined;
    mocks.integration.isInitialLoading = true;
    render(<RepositoryAccess />);

    expect(screen.queryByTestId('github-pat')).toBeNull();
    expect(screen.queryByTestId('github-connections')).toBeNull();
  });
});
