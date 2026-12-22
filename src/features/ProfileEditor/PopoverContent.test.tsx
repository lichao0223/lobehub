/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PopoverContent from './PopoverContent';

const mocks = vi.hoisted(() => ({
  featureGates: { marketplace: true } as Record<string, boolean>,
  navigate: vi.fn(),
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: keyof typeof mocks.featureGates) => mocks.featureGates[gate],
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mocks.navigate,
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();

  return {
    ...actual,
    createStaticStyles: () => new Proxy({}, { get: (_target, key) => String(key) }),
  };
});

vi.mock('@/features/ChatInput/ActionBar/Tools/ToolsList', () => ({
  default: ({ items }: { items: Array<{ key?: string; label?: ReactNode }> }) => (
    <div data-testid="tools-list">
      {items.map((item) => (
        <span key={String(item.key)}>{item.label}</span>
      ))}
    </div>
  ),
  toolsListStyles: { item: 'item', itemContent: 'itemContent', itemIcon: 'itemIcon' },
}));

vi.mock('@/features/ChatInput/ActionBar/Tools/ScrollSignalContext', () => ({
  ScrollSignalProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const items = [{ key: 'skill-1', label: 'Skill One' }];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.featureGates.marketplace = true;
});

describe('PopoverContent marketplace gate', () => {
  it('renders the footer entries and management link when marketplace is open', () => {
    const onClose = vi.fn();

    const { container } = render(
      <PopoverContent
        manageSkills
        items={items}
        onClose={onClose}
        onConnectForAgent={vi.fn()}
        onOpenStore={vi.fn()}
      />,
    );

    expect(screen.getByText('tools.plugins.management')).toBeTruthy();
    expect(screen.getByText('skillStore.title')).toBeTruthy();
    expect(screen.getByText('settingAgent.tools.connection.connectForAgent')).toBeTruthy();
    expect(container.querySelector('.footer')).not.toBeNull();

    fireEvent.click(screen.getByText('tools.plugins.management'));

    expect(onClose).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith('/marketplace/skill/installed');
  });

  it('hides every footer entry and drops the empty footer container when marketplace is closed', () => {
    mocks.featureGates.marketplace = false;

    const { container } = render(
      <PopoverContent
        manageSkills
        items={items}
        onConnectForAgent={vi.fn()}
        onOpenStore={vi.fn()}
      />,
    );

    expect(screen.getByText('Skill One')).toBeTruthy();
    expect(screen.queryByText('tools.plugins.management')).toBeNull();
    expect(screen.queryByText('skillStore.title')).toBeNull();
    expect(screen.queryByText('settingAgent.tools.connection.connectForAgent')).toBeNull();
    expect(container.querySelector('.footer')).toBeNull();
  });

  it('uses the tools management label on the tools-only picker', () => {
    render(<PopoverContent toolsOnly items={items} />);

    expect(screen.getByText('tools.picker.management')).toBeTruthy();
    expect(screen.queryByText('skillStore.title')).toBeNull();
  });
});
