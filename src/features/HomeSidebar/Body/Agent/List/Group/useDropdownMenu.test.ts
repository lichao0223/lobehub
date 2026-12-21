/**
 * @vitest-environment happy-dom
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useGroupDropdownMenu } from './useDropdownMenu';

const createAgentMenuItem = vi.hoisted(() =>
  vi.fn((): { key: string } | null => ({ key: 'newAgent' })),
);
const createGroupChatMenuItem = vi.hoisted(() =>
  vi.fn((): { key: string } | null => ({ key: 'newGroupChat' })),
);

vi.mock('@lobehub/ui', () => ({
  Icon: () => null,
}));

vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => null,
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {},
}));

vi.mock('@/store/home', () => ({
  useHomeStore: (selector: (state: { refreshAgentList: () => void }) => unknown) =>
    selector({ refreshAgentList: vi.fn() }),
}));

vi.mock('../../../../hooks', () => ({
  useCreateMenuItems: () => ({
    createAgentMenuItem,
    createGroupChatMenuItem,
  }),
  useSessionGroupMenuItems: () => ({
    configGroupMenuItem: () => ({ key: 'config' }),
    deleteGroupMenuItem: () => ({ key: 'delete' }),
    renameGroupMenuItem: () => ({ key: 'rename' }),
  }),
}));

vi.mock('../../useSidebarGroupVisibility', () => ({
  useSidebarGroupVisibility: () => ({ setSidebarGroupVisible: vi.fn() }),
}));

const getMenuLayout = (items: ReturnType<typeof useGroupDropdownMenu>) =>
  (items ?? []).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    if ('type' in item && item.type === 'divider') return ['divider'];
    if ('key' in item && item.key) return [item.key];
    return [];
  });

describe('Category useGroupDropdownMenu', () => {
  beforeEach(() => {
    createAgentMenuItem.mockReset().mockReturnValue({ key: 'newAgent' });
    createGroupChatMenuItem.mockReset().mockReturnValue({ key: 'newGroupChat' });
  });

  it('offers one agent creation entry with the current category context', () => {
    const { result } = renderHook(() =>
      useGroupDropdownMenu({
        anchor: null,
        id: 'group-1',
        isCustomGroup: true,
        name: 'Coding',
        openConfigGroupModal: vi.fn(),
        visibility: 'private',
      }),
    );

    expect(getMenuLayout(result.current)).toEqual([
      'newAgent',
      'newGroupChat',
      'divider',
      'rename',
      'config',
      'hideFromSidebar',
      'divider',
      'delete',
    ]);
    expect(createAgentMenuItem).toHaveBeenCalledWith({
      groupId: 'group-1',
      visibility: 'private',
    });
  });

  it('drops the create entries and their divider when the createAgent gate is closed', () => {
    createAgentMenuItem.mockReturnValue(null);
    createGroupChatMenuItem.mockReturnValue(null);

    const { result } = renderHook(() =>
      useGroupDropdownMenu({
        anchor: null,
        id: 'group-1',
        isCustomGroup: true,
        name: 'Coding',
        openConfigGroupModal: vi.fn(),
        visibility: 'private',
      }),
    );

    expect(getMenuLayout(result.current)).toEqual([
      'rename',
      'config',
      'hideFromSidebar',
      'divider',
      'delete',
    ]);
  });
});
