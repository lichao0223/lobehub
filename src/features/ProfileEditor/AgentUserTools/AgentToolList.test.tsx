/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConnectorWithTools } from '@/store/tool/slices/connector/types';

import AgentToolList from './AgentToolList';

const AGENT = 'agt_1';

interface MockToolOption {
  canDisable: boolean;
  detail?: ReactNode;
  enabled: boolean;
  group: 'community' | 'custom' | 'lobehub';
  icon?: ReactNode;
  id: string;
  searchText?: string;
  title: string;
  unavailableMcp?: ConnectorWithTools;
}

const mocks = vi.hoisted(() => ({
  agentConnectors: [] as ConnectorWithTools[],
  canEdit: true,
  featureGates: { marketplace: true } as Record<string, boolean>,
  isComposioEnabled: true,
  navigate: vi.fn(),
  openAgentStore: vi.fn(),
  popoverProps: [] as Array<{ items: unknown[]; onConnectForAgent?: () => void }>,
  toolOptions: [] as MockToolOption[],
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: keyof typeof mocks.featureGates) => mocks.featureGates[gate],
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => null,
}));

vi.mock('@/business/client/hooks/useIsWorkspaceOwner', () => ({
  useIsWorkspaceOwner: () => false,
}));

vi.mock('@/components/AsyncBoundary', () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

vi.mock('@/features/AgentSkillStore', () => ({
  createAgentSkillStoreModal: mocks.openAgentStore,
}));

vi.mock('@/features/ChatInput/ActionBar/Tools/useControls', () => ({
  useControls: () => ({
    canEdit: mocks.canEdit,
    setPolicy: vi.fn(),
    toolOptions: mocks.toolOptions,
    totalCount: mocks.toolOptions.length,
  }),
}));

vi.mock('@/features/ChatInput/ActionBar/components/ActionDropdown', () => ({
  default: ({ children, popupRender }: { children?: ReactNode; popupRender?: () => ReactNode }) => (
    <div data-testid="action-dropdown">
      {children}
      {popupRender?.()}
    </div>
  ),
}));

vi.mock('@/features/ChatInput/store', () => ({
  createStore: () => ({}),
  Provider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mocks.navigate,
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

vi.mock('@/store/serverConfig', () => ({
  serverConfigSelectors: {
    enableComposio: (state: { enableComposio: boolean }) => state.enableComposio,
  },
  useServerConfigStore: (selector: (s: { enableComposio: boolean }) => unknown) =>
    selector({ enableComposio: mocks.isComposioEnabled }),
}));

vi.mock('@/store/tool', () => {
  const state = () => ({
    connectors: [],
    copyConnectorToAgent: vi.fn(),
    detachConnectorFromAgent: vi.fn(),
    fetchConnectors: vi.fn(),
    isConnectorsInit: true,
    useFetchAgentConnectors: () => ({
      error: undefined,
      isValidating: false,
      revalidate: vi.fn(),
    }),
  });

  return {
    useToolStore: Object.assign((selector: (s: unknown) => unknown) => selector(state()), {
      getState: state,
    }),
  };
});

vi.mock('@/store/tool/slices/connector/selectors', () => ({
  connectorSelectors: {
    agentConnectors: () => () => mocks.agentConnectors,
    connectorList: () => [],
    isAgentConnectorsInit: () => () => true,
  },
  isLibraryConnectorForAgent: () => true,
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: { user: { id: string } }) => unknown) =>
    selector({ user: { id: 'user_1' } }),
}));

vi.mock('../PluginTag', () => ({
  default: ({ extra, pluginId }: { extra?: ReactNode; pluginId: string }) => (
    <div data-testid={`row-${pluginId}`}>{extra}</div>
  ),
}));

vi.mock('../PopoverContent', () => ({
  default: ({
    items,
    onConnectForAgent,
  }: {
    items: Array<{
      children?: Array<{ key?: string; label?: ReactNode }>;
      key?: string;
      label?: ReactNode;
    }>;
    onConnectForAgent?: () => void;
  }) => {
    mocks.popoverProps.push({ items, onConnectForAgent });

    return (
      <div data-testid="profile-popover">
        <div data-testid="tools-list">
          {items
            .flatMap((item) => item.children ?? [item])
            .map((item) => (
              <div key={String(item.key)}>{item.label}</div>
            ))}
        </div>
        {onConnectForAgent ? (
          <button type="button" onClick={onConnectForAgent}>
            settingAgent.tools.connection.connectForAgent
          </button>
        ) : null}
      </div>
    );
  },
}));

vi.mock('../ToolListGroup', () => ({
  default: ({
    addControl,
    extra,
    rows,
    title,
  }: {
    addControl?: ReactNode;
    extra?: ReactNode;
    rows?: ReactNode[];
    title?: ReactNode;
  }) => (
    <div>
      <span>{title}</span>
      {extra}
      {addControl}
      <div data-testid="group-rows">{rows}</div>
    </div>
  ),
}));

vi.mock('./CapabilitySettingsButton', () => ({
  default: () => null,
  isConfigurableCapability: () => false,
}));

vi.mock('./ConnectionMenu', () => ({
  default: () => <div data-testid="connection-menu" />,
}));

const connector = (overrides: Partial<ConnectorWithTools> = {}): ConnectorWithTools => ({
  agentId: null,
  credentials: null,
  id: 'row-notion',
  identifier: 'notion',
  isEnabled: true,
  mcpConnectionType: 'http',
  mcpServerUrl: 'https://example.com/mcp',
  metadata: null,
  name: 'Notion MCP',
  sourceType: 'custom',
  status: 'connected',
  tools: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.agentConnectors = [];
  mocks.canEdit = true;
  mocks.featureGates.marketplace = true;
  mocks.isComposioEnabled = true;
  mocks.popoverProps = [];
  mocks.toolOptions = [
    {
      canDisable: true,
      enabled: true,
      group: 'custom',
      id: 'notion',
      searchText: 'notion',
      title: 'Notion MCP',
      unavailableMcp: connector(),
    },
  ];
});

describe('AgentToolList marketplace gate', () => {
  it('keeps the unavailable MCP row and hides its manage button and connect-for-agent entry when marketplace is closed', () => {
    mocks.featureGates.marketplace = false;

    render(<AgentToolList agentId={AGENT} group={{ title: 'Tools' }} />);

    expect(screen.getByText('Notion MCP')).toBeTruthy();
    expect(screen.getByText('connector.notConnected')).toBeTruthy();
    expect(screen.queryByText('settingAgent.tools.connection.manage')).toBeNull();
    expect(screen.queryByText('settingAgent.tools.connection.connectForAgent')).toBeNull();
    expect(mocks.popoverProps.at(-1)?.onConnectForAgent).toBeUndefined();
  });

  it('shows the unavailable MCP manage button and the connect-for-agent entry when marketplace is open', () => {
    render(<AgentToolList agentId={AGENT} group={{ title: 'Tools' }} />);

    const manageButton = screen.getByRole('button', {
      name: 'settingAgent.tools.connection.manage',
    });
    fireEvent.click(manageButton);

    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.stringContaining('/marketplace/mcp/installed'),
    );

    const connectButton = screen.getByRole('button', {
      name: 'settingAgent.tools.connection.connectForAgent',
    });
    fireEvent.click(connectButton);

    expect(mocks.openAgentStore).toHaveBeenCalledWith(AGENT);
  });
});
