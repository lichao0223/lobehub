/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AgentUserTools from './index';

const mocks = vi.hoisted(() => ({
  featureGates: { marketplace: true } as Record<string, boolean>,
  groups: [] as Array<{ extra?: ReactNode; kind?: string; title?: string }>,
  navigate: vi.fn(),
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: keyof typeof mocks.featureGates) => mocks.featureGates[gate],
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => null,
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mocks.navigate,
}));

vi.mock('@/store/agent', () => ({
  useAgentStore: (selector: (state: { activeAgentId: string }) => unknown) =>
    selector({ activeAgentId: 'agt_1' }),
}));

vi.mock('@/features/ProfileEditor/AgentTool', () => ({
  default: ({ group, kind }: { group?: { extra?: ReactNode; title?: string }; kind?: string }) => {
    mocks.groups.push({ extra: group?.extra, kind, title: group?.title });

    return (
      <div data-kind={kind} data-testid="agent-tool">
        <span>{group?.title}</span>
        {group?.extra}
      </div>
    );
  },
}));

vi.mock('./AgentToolList', () => ({
  default: ({ group }: { group?: { extra?: ReactNode; title?: string } }) => {
    mocks.groups.push({ extra: group?.extra, kind: 'tools', title: group?.title });

    return (
      <div data-testid="agent-tool-list">
        <span>{group?.title}</span>
        {group?.extra}
      </div>
    );
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.featureGates.marketplace = true;
  mocks.groups.length = 0;
});

describe('AgentUserTools marketplace gate', () => {
  it.each(['skills', 'tools'] as const)(
    'hides the manage library button on the %s page when marketplace is closed',
    (kind) => {
      mocks.featureGates.marketplace = false;

      render(<AgentUserTools agentId="agt_1" kind={kind} />);

      expect(
        screen.getByText(
          kind === 'skills'
            ? 'settingAgent.skillsPage.group.title'
            : 'settingAgent.toolsPage.group.title',
        ),
      ).toBeTruthy();
      expect(screen.queryByText('settingAgent.tools.manageLibrary')).toBeNull();
      expect(screen.queryByRole('button', { name: 'settingAgent.tools.manageLibrary' })).toBeNull();
      expect(mocks.groups.at(-1)?.extra).toBeUndefined();
    },
  );

  it('renders the manage library button and opens the installed skills when marketplace is open', () => {
    render(<AgentUserTools agentId="agt_1" kind="skills" />);

    const button = screen.getByRole('button', { name: 'settingAgent.tools.manageLibrary' });
    fireEvent.click(button);

    expect(mocks.navigate).toHaveBeenCalledWith('/marketplace/skill/installed');
  });

  it('renders the manage library button and opens the installed connectors on the tools page', () => {
    render(<AgentUserTools agentId="agt_1" kind="tools" />);

    const button = screen.getByRole('button', { name: 'settingAgent.tools.manageLibrary' });
    fireEvent.click(button);

    expect(mocks.navigate).toHaveBeenCalledWith('/marketplace/connector/installed');
  });
});
