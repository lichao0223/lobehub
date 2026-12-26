/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AgentForkTag from './AgentForkTag';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

const navigate = vi.fn();

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => navigate,
}));

vi.mock('./useAgentMarketTags', () => ({
  useAgentMarketTags: () => ({ forkSource: { identifier: 'market-agent', name: 'Upstream' } }),
}));

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
  navigate.mockClear();
});

describe('AgentForkTag', () => {
  it('shows the fork source when the marketplace gate is open', () => {
    render(<AgentForkTag />);

    expect(screen.getByText(/Upstream/)).toBeInTheDocument();
  });

  // The tag's only action is a marketplace deep link, so a closed gate must not
  // leave a dead-end tag on the profile header (CUST-030).
  it('renders nothing when the marketplace gate is closed', () => {
    featureGatesMock.marketplace = false;

    const { container } = render(<AgentForkTag />);

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText(/Upstream/)).toBeNull();
  });
});
