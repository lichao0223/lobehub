/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AppsPage from './index';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

const navigate = vi.fn();

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => navigate,
}));

// Scenes only paint marketing screenshots; the messenger rows under test are
// the only part that navigates.
vi.mock('./scenes', () => ({
  CliScene: () => null,
  DesktopScene: () => null,
  MobileScene: () => null,
}));

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
  navigate.mockClear();
});

describe('AppsPage messenger channel rows', () => {
  it('offers "open app" for every messenger channel when the marketplace gate is open', () => {
    render(<AppsPage />);

    expect(
      screen.getAllByRole('button', { name: 'apps.messenger.openApp' }).length,
    ).toBeGreaterThan(0);
  });

  // Each messenger app is installed from its marketplace page, so a closed
  // marketplace gate must leave no button that leads there — the channel names
  // stay as information (CUST-030).
  it('keeps the channel rows but renders no "open app" button when the gate is closed', () => {
    featureGatesMock.marketplace = false;

    render(<AppsPage />);

    expect(screen.getByText('apps.messenger.title')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'apps.messenger.openApp' })).toBeNull();
  });
});
