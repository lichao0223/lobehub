/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LobeBenchSettings from './index';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

vi.mock('@/features/Workspace/WorkspaceLink', () => ({
  default: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
});

describe('LobeBenchSettings', () => {
  it('links the connector manager when the marketplace gate is open', () => {
    render(<LobeBenchSettings />);

    expect(screen.getByRole('link', { name: 'connections.openManager' })).toHaveAttribute(
      'href',
      expect.stringContaining('/marketplace/connector/installed'),
    );
  });

  // Connectors are managed inside the marketplace, so the entry is a dead end
  // when that gate is closed; the explanation above it still applies (CUST-030).
  it('keeps the explanation but drops the manager link when the gate is closed', () => {
    featureGatesMock.marketplace = false;

    render(<LobeBenchSettings />);

    expect(screen.getByText('connections.settingsHint')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'connections.openManager' })).toBeNull();
  });
});
