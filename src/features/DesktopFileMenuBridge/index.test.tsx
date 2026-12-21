/**
 * @vitest-environment happy-dom
 */
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import DesktopFileMenuBridge from './index';

const mocks = vi.hoisted(() => ({
  createEmptyGroup: vi.fn(),
  createPage: vi.fn(),
  createAgentEnabled: true,
  handlers: new Map<string, () => unknown>(),
  navigate: vi.fn(),
  openCreateAgentModal: vi.fn(),
  switchTopic: vi.fn(),
}));

vi.mock('@lobechat/electron-client-ipc', () => ({
  useWatchBroadcast: (event: string, handler: () => unknown) => {
    mocks.handlers.set(event, handler);
  },
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: string) =>
    gate === 'createAgent' ? mocks.createAgentEnabled : true,
}));

vi.mock('@/features/AgentIdentityModal/useOpenCreateAgentModal', () => ({
  useOpenCreateAgentModal: () => mocks.openCreateAgentModal,
}));

vi.mock('@/features/HomeSidebar/hooks/useCreateMenuItems', () => ({
  useCreateMenuItems: () => ({
    createEmptyGroup: mocks.createEmptyGroup,
    createPage: mocks.createPage,
  }),
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mocks.navigate,
}));

vi.mock('@/store/agent', () => ({
  useAgentStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ activeAgentId: undefined }),
}));

vi.mock('@/store/agent/selectors', () => ({
  builtinAgentSelectors: { inboxAgentId: () => undefined },
}));

vi.mock('@/store/chat', () => ({
  useChatStore: { getState: () => ({ switchTopic: mocks.switchTopic }) },
}));

describe('DesktopFileMenuBridge', () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.createAgentEnabled = true;
    vi.clearAllMocks();
  });

  it('opens the create-agent form when the createNewAgent broadcast arrives', () => {
    render(<DesktopFileMenuBridge />);

    act(() => {
      mocks.handlers.get('createNewAgent')?.();
    });

    expect(mocks.openCreateAgentModal).toHaveBeenCalledTimes(1);
  });

  it('creates an empty group when the createNewAgentGroup broadcast arrives', () => {
    render(<DesktopFileMenuBridge />);

    act(() => {
      mocks.handlers.get('createNewAgentGroup')?.();
    });

    expect(mocks.createEmptyGroup).toHaveBeenCalledTimes(1);
  });

  it('ignores both creation broadcasts while the createAgent gate is closed', () => {
    mocks.createAgentEnabled = false;
    render(<DesktopFileMenuBridge />);

    act(() => {
      mocks.handlers.get('createNewAgent')?.();
      mocks.handlers.get('createNewAgentGroup')?.();
    });

    expect(mocks.openCreateAgentModal).not.toHaveBeenCalled();
    expect(mocks.createEmptyGroup).not.toHaveBeenCalled();
  });
});
