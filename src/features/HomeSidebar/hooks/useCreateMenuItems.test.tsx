/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCreateMenuItems } from './useCreateMenuItems';

const openIdentityModalMock = vi.hoisted(() => vi.fn());
const refreshAgentListMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const addGroupMock = vi.hoisted(() => vi.fn());
const switchToGroupMock = vi.hoisted(() => vi.fn());
const createGroupMock = vi.hoisted(() => vi.fn());
const loadGroupsMock = vi.hoisted(() => vi.fn());
const createNewPageMock = vi.hoisted(() => vi.fn());
const messageErrorMock = vi.hoisted(() => vi.fn());
const navigateMock = vi.hoisted(() => vi.fn());
const openCreateGroupModalMock = vi.hoisted(() => vi.fn());
const featureGatesMock = vi.hoisted(() => ({
  createAgent: true,
  marketplace: true,
}));
const agentModalMock = vi.hoisted(() => ({
  current: undefined as
    | {
        openCreateGroupModal?: (id?: string, v?: string) => void;
        openCreateModal?: (type: 'agent' | 'group', options?: object) => void;
      }
    | undefined,
}));

vi.mock('@lobechat/const', () => ({
  isDesktop: true,
}));

vi.mock('antd', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  App: {
    useApp: () => ({
      message: { error: messageErrorMock },
      notification: { error: vi.fn() },
    }),
  },
}));

vi.mock('react-router', () => ({
  useNavigate: () => navigateMock,
}));

vi.mock('swr/mutation', () => ({
  default: () => ({
    isMutating: false,
    trigger: vi.fn(),
  }),
}));

vi.mock('@/components/ChatGroupWizard/templates', () => ({
  useGroupTemplates: () => [],
}));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: keyof typeof featureGatesMock) => featureGatesMock[gate],
}));

vi.mock('@/features/AgentIdentityModal/useOpenCreateAgentModal', () => ({
  useOpenCreateAgentModal: () => openIdentityModalMock,
}));

vi.mock('@/features/HomeSidebar/Body/Agent/ModalProvider', () => ({
  useOptionalAgentModal: () => agentModalMock.current,
}));

vi.mock('@/services/chatGroup', () => ({
  chatGroupService: {
    createGroupWithMembers: vi.fn(),
  },
}));

vi.mock('@/store/agentGroup', () => ({
  useAgentGroupStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      createGroup: createGroupMock,
      loadGroups: loadGroupsMock,
    }),
}));

vi.mock('@/store/home', () => ({
  useHomeStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      addGroup: addGroupMock,
      refreshAgentList: refreshAgentListMock,
      switchToGroup: switchToGroupMock,
    }),
}));

vi.mock('@/store/page', () => ({
  pageActions: { createNewPage: createNewPageMock },
}));

const isActionItem = (
  item: unknown,
): item is {
  label?: unknown;
  key: string;
  onClick?: (info: { domEvent?: { stopPropagation?: () => void } }) => Promise<void> | void;
} => !!item && typeof item === 'object' && 'key' in item;

const menuKeys = (items: unknown[]) =>
  items.map((item) =>
    isActionItem(item)
      ? item.key
      : item && typeof item === 'object' && 'type' in item
        ? item.type
        : item,
  );

describe('useCreateMenuItems', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agentModalMock.current = undefined;
    featureGatesMock.createAgent = true;
    featureGatesMock.marketplace = true;
  });

  it('opens the identity form through the provider when one is mounted', () => {
    const openCreateModal = vi.fn();
    agentModalMock.current = { openCreateModal };
    const { result } = renderHook(() => useCreateMenuItems());

    const item = result.current.createAgentMenuItem({ groupId: 'grp', visibility: 'private' });
    act(() => {
      void (item as any).onClick({ domEvent: { stopPropagation: vi.fn() } });
    });

    expect(openCreateModal).toHaveBeenCalledWith('agent', {
      groupId: 'grp',
      visibility: 'private',
    });
    expect(openIdentityModalMock).not.toHaveBeenCalled();
  });

  // Surfaces outside the provider (desktop File menu, ⌘K) used to create a
  // blank agent here; every entry now goes through the form.
  it('opens the identity form directly without a provider instead of creating a blank agent', () => {
    const { result } = renderHook(() => useCreateMenuItems());

    result.current.openCreateAgentModal({ visibility: 'private' });

    expect(openIdentityModalMock).toHaveBeenCalledWith({ visibility: 'private' });
  });

  it('adds Agent-list and Market entries while omitting Page creation', async () => {
    const { result } = renderHook(() => useCreateMenuItems());

    const items = result.current.createTopLevelMenuItems();
    const itemKeys = items.map((item) =>
      isActionItem(item)
        ? item.key
        : item && typeof item === 'object' && 'type' in item
          ? item.type
          : item,
    );

    expect(itemKeys).toEqual([
      'newAgent',
      'newGroupChat',
      'divider',
      'addAgentFromList',
      'addAgentFromMarket',
    ]);

    const listItem = items.find((item) => isActionItem(item) && item.key === 'addAgentFromList');

    if (!isActionItem(listItem)) {
      throw new Error('Expected Agent-list menu item');
    }

    expect(listItem.label).toBe('addAgentFromList');

    const listStopPropagation = vi.fn();
    await act(async () => {
      await listItem.onClick?.({ domEvent: { stopPropagation: listStopPropagation } });
    });

    expect(listStopPropagation).toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith('/agents');

    const marketItem = items.find(
      (item) => isActionItem(item) && item.key === 'addAgentFromMarket',
    );

    if (!isActionItem(marketItem)) {
      throw new Error('Expected market agent menu item');
    }

    expect(marketItem.label).toBe('addAgentFromMarket');

    const stopPropagation = vi.fn();
    navigateMock.mockClear();
    await act(async () => {
      await marketItem.onClick?.({ domEvent: { stopPropagation } });
    });

    expect(stopPropagation).toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/agent');
  });

  it('opens the agent list on the Private tab for the private bucket', async () => {
    const { result } = renderHook(() => useCreateMenuItems());

    const listItem = result.current.createAgentListMenuItem({ visibility: 'private' });

    if (!isActionItem(listItem)) {
      throw new Error('Expected Agent-list menu item');
    }

    expect(listItem.key).toBe('addPrivateAgentFromList');

    navigateMock.mockClear();
    await act(async () => {
      await listItem.onClick?.({ domEvent: { stopPropagation: vi.fn() } });
    });

    expect(navigateMock).toHaveBeenCalledWith('/agents?tab=private');
  });

  it('opens the naming modal when creating a category inside the modal provider', async () => {
    agentModalMock.current = { openCreateGroupModal: openCreateGroupModalMock };

    const { result } = renderHook(() => useCreateMenuItems());

    const groupItem = result.current.createSessionGroupMenuItem({ visibility: 'private' });

    if (!isActionItem(groupItem)) {
      throw new Error('Expected session group menu item');
    }

    await act(async () => {
      await groupItem.onClick?.({ domEvent: { stopPropagation: vi.fn() } });
    });

    expect(openCreateGroupModalMock).toHaveBeenCalledWith(undefined, 'private');
    expect(addGroupMock).not.toHaveBeenCalled();
  });

  it('falls back to default-name creation without the modal provider', async () => {
    const { result } = renderHook(() => useCreateMenuItems());

    const groupItem = result.current.createSessionGroupMenuItem();

    if (!isActionItem(groupItem)) {
      throw new Error('Expected session group menu item');
    }

    await act(async () => {
      await groupItem.onClick?.({ domEvent: { stopPropagation: vi.fn() } });
    });

    expect(addGroupMock).toHaveBeenCalledWith('sessionGroup.newGroup', undefined);
    expect(openCreateGroupModalMock).not.toHaveBeenCalled();
  });

  it('uses an action-oriented label for category management', () => {
    const { result } = renderHook(() => useCreateMenuItems());

    const configItem = result.current.configMenuItem(vi.fn());

    if (!isActionItem(configItem)) {
      throw new Error('Expected category management menu item');
    }

    expect(configItem.label).toBe('sessionGroup.manageCategory');
  });

  describe('feature gates (CUST-030)', () => {
    it('returns an empty top-level menu and every create item hidden when createAgent is closed', () => {
      featureGatesMock.createAgent = false;

      const { result } = renderHook(() => useCreateMenuItems());

      expect(result.current.createTopLevelMenuItems()).toEqual([]);
      // Every direct caller gets null too, so no surface can still render one
      // of these entries on its own.
      expect(result.current.createAgentMenuItem()).toBeNull();
      expect(result.current.createGroupChatMenuItem()).toBeNull();
      expect(result.current.createAgentListMenuItem()).toBeNull();
      expect(result.current.createMarketAgentMenuItem()).toBeNull();
    });

    it('drops only the marketplace item when only the marketplace gate is closed', () => {
      featureGatesMock.marketplace = false;

      const { result } = renderHook(() => useCreateMenuItems());

      expect(menuKeys(result.current.createTopLevelMenuItems())).toEqual([
        'newAgent',
        'newGroupChat',
        'divider',
        'addAgentFromList',
      ]);
      expect(result.current.createMarketAgentMenuItem()).toBeNull();
      expect(result.current.createAgentMenuItem()).not.toBeNull();
      expect(result.current.createGroupChatMenuItem()).not.toBeNull();
      expect(result.current.createAgentListMenuItem()).not.toBeNull();
    });

    it('returns an empty top-level menu when both gates are closed', () => {
      featureGatesMock.createAgent = false;
      featureGatesMock.marketplace = false;

      const { result } = renderHook(() => useCreateMenuItems());

      expect(result.current.createTopLevelMenuItems()).toEqual([]);
    });
  });
});
