/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConnectorWithTools } from '@/store/tool/slices/connector/types';

import ConnectionMenu from './ConnectionMenu';

const AGENT = 'agt_1';

const mocks = vi.hoisted(() => ({
  agentConnectors: [] as ConnectorWithTools[],
  connectors: [] as ConnectorWithTools[],
  featureGates: { marketplace: true } as Record<string, boolean>,
  navigate: vi.fn(),
  openAgentStore: vi.fn(),
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: keyof typeof mocks.featureGates) => mocks.featureGates[gate],
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => null,
}));

vi.mock('@/features/AgentSkillStore', () => ({
  createAgentSkillStoreModal: mocks.openAgentStore,
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mocks.navigate,
}));

vi.mock('@lobehub/ui', () => ({
  ActionIcon: ({ 'aria-label': ariaLabel }: { 'aria-label'?: string }) => (
    <button aria-label={ariaLabel} type="button" />
  ),
  Center: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DropdownMenu: ({
    items,
  }: {
    items?: Array<{ key: string; label?: ReactNode; onClick?: () => void }>;
  }) => (
    <div data-testid="dropdown-menu">
      {items?.map((item) => (
        <button key={item.key} type="button" onClick={item.onClick}>
          {item.label}
        </button>
      ))}
    </div>
  ),
  Icon: () => null,
  confirmModal: ({ onOk }: { onOk: () => Promise<void> }) => onOk(),
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock('@/store/agent', () => {
  const state = () => ({ updateAgentConfigById: vi.fn() });

  return {
    useAgentStore: Object.assign((selector: (s: unknown) => unknown) => selector(state()), {
      getState: state,
    }),
  };
});

vi.mock('@/store/agent/selectors', () => ({
  agentSelectors: {
    getAgentConfigById: () => () => ({ plugins: [] }),
  },
}));

vi.mock('@/store/tool', () => {
  const state = () => ({
    connectors: mocks.connectors,
    copyConnectorToAgent: vi.fn(),
    detachConnectorFromAgent: vi.fn(),
    fetchConnectors: vi.fn(),
  });

  return {
    useToolStore: Object.assign((selector: (s: unknown) => unknown) => selector(state()), {
      getState: state,
    }),
  };
});

vi.mock('@/store/tool/slices/connector/selectors', () => ({
  isLibraryConnectorForAgent: () => true,
}));

const connector = (overrides: Partial<ConnectorWithTools> = {}): ConnectorWithTools => ({
  agentId: AGENT,
  credentials: null,
  id: 'row-own',
  identifier: 'notion',
  isEnabled: true,
  mcpConnectionType: 'http',
  mcpServerUrl: 'https://example.com/mcp',
  metadata: null,
  name: 'Notion',
  sourceType: 'custom',
  status: 'connected',
  tools: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.agentConnectors = [];
  mocks.connectors = [];
  mocks.featureGates.marketplace = true;
});

describe('ConnectionMenu marketplace gate', () => {
  it('hides the manage item but keeps the library fallback when marketplace is closed', () => {
    mocks.featureGates.marketplace = false;

    render(
      <ConnectionMenu agentId={AGENT} fallbackConnectionId="row-lib" ownConnection={connector()} />,
    );

    expect(screen.queryByText('settingAgent.tools.connection.manage')).toBeNull();
    expect(screen.getByText('settingAgent.tools.connection.useLibrary')).toBeTruthy();
  });

  it('opens the own connection settings from the manage item when marketplace is open', () => {
    render(
      <ConnectionMenu agentId={AGENT} fallbackConnectionId="row-lib" ownConnection={connector()} />,
    );

    fireEvent.click(screen.getByText('settingAgent.tools.connection.manage'));

    expect(mocks.navigate).toHaveBeenCalledWith(
      '/marketplace/connector/installed?open=agent-connector%3Arow-own',
    );
  });

  it('hides the Composio second-account item when marketplace is closed', () => {
    mocks.featureGates.marketplace = false;

    render(
      <ConnectionMenu
        agentId={AGENT}
        libraryConnection={connector({
          agentId: null,
          id: 'row-lib',
          metadata: { composio: { connectedAccountId: 'ca_1' } },
        })}
      />,
    );

    expect(screen.queryByText('settingAgent.tools.connection.createAccount')).toBeNull();
    expect(screen.queryByLabelText('settingAgent.tools.connection.menu')).toBeNull();
  });

  it('connects a second Composio account from the menu when marketplace is open', () => {
    render(
      <ConnectionMenu
        agentId={AGENT}
        libraryConnection={connector({
          agentId: null,
          id: 'row-lib',
          metadata: { composio: { connectedAccountId: 'ca_1' } },
        })}
      />,
    );

    fireEvent.click(screen.getByText('settingAgent.tools.connection.createAccount'));

    expect(mocks.openAgentStore).toHaveBeenCalledWith(AGENT);
  });

  it('keeps the non-Composio create item when marketplace is closed', () => {
    mocks.featureGates.marketplace = false;

    render(
      <ConnectionMenu
        agentId={AGENT}
        libraryConnection={connector({ agentId: null, id: 'row-lib' })}
      />,
    );

    expect(screen.getByText('settingAgent.tools.connection.create')).toBeTruthy();
  });
});
