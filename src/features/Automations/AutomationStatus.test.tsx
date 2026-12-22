/**
 * @vitest-environment happy-dom
 */
import type { InboundWebhookItem } from '@lobechat/types';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationStatusReason } from './AutomationStatus';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

vi.mock('@/features/Workspace/WorkspaceLink', () => ({
  default: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

// The reconnection remedy: a credential failure that only the connector's own
// settings page can fix.
const reconnectItem = {
  connector: { identifier: 'mcp-connector' },
  lastError: 'auth',
  status: 'error',
} as unknown as InboundWebhookItem;

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
});

describe('AutomationStatusReason', () => {
  it('links the connector settings when the marketplace gate is open', () => {
    render(<AutomationStatusReason item={reconnectItem} />);

    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('/marketplace/connector/installed'),
    );
  });

  // The remedy lives on a marketplace page, so a closed gate keeps the reason
  // text — which explains what is wrong — and drops only the link (CUST-030).
  it('keeps the reason but drops the link when the marketplace gate is closed', () => {
    featureGatesMock.marketplace = false;

    render(<AutomationStatusReason item={reconnectItem} />);

    expect(screen.getByText('automations.error.auth')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
