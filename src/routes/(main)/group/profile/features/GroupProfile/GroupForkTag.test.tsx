/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import GroupForkTag from './GroupForkTag';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

const navigate = vi.fn();

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => navigate,
}));

vi.mock('./useGroupMarketTags', () => ({
  useGroupMarketTags: () => ({ forkSource: { identifier: 'market-group', name: 'Upstream' } }),
}));

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
  navigate.mockClear();
});

describe('GroupForkTag', () => {
  it('shows the fork source when the marketplace gate is open', () => {
    render(<GroupForkTag />);

    expect(screen.getByText(/Upstream/)).toBeInTheDocument();
  });

  // The tag's only action is a marketplace deep link, so a closed gate must not
  // leave a dead-end tag on the group profile header (CUST-030).
  it('renders nothing when the marketplace gate is closed', () => {
    featureGatesMock.marketplace = false;

    const { container } = render(<GroupForkTag />);

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText(/Upstream/)).toBeNull();
  });
});
