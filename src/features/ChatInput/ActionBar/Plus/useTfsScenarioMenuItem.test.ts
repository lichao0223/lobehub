import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useTfsScenarioMenuItem } from './useTfsScenarioMenuItem';

const mocks = vi.hoisted(() => ({
  addChatContextSelection: vi.fn(),
  createTfsScenarioModal: vi.fn(),
  contextSelectionKey: 'project:prj_1' as string | undefined,
  tfsScenario: { project: 'RSMP', workItemId: 42 } as
    { project: string; workItemId: number } | undefined,
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/features/Tfs/TfsScenarioModal', () => ({
  createTfsScenarioModal: mocks.createTfsScenarioModal,
}));

vi.mock('@/store/file', () => ({
  useFileStore: { getState: () => ({ addChatContextSelection: mocks.addChatContextSelection }) },
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (state: object) => unknown) =>
    selector({ preference: { tfsScenario: mocks.tfsScenario } }),
}));

vi.mock('../../store', () => ({
  useChatInputStore: (selector: (state: object) => unknown) =>
    selector({ contextSelectionKey: mocks.contextSelectionKey }),
}));

describe('useTfsScenarioMenuItem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.contextSelectionKey = 'project:prj_1';
    mocks.tfsScenario = { project: 'RSMP', workItemId: 42 };
  });

  // ROOT CAUSE: the project Home composer only rendered `FileUpload`, whose rows
  // were the three upload entries. This row is what the composer now appends.
  it('offers the TFS scenario row under the key the composer menu asserts', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    expect(result.current).toMatchObject({ key: 'tfs-scenario', label: 'tfsScenario.menu' });
  });

  it('closes the menu and opens the picker with the remembered choice', () => {
    const close = vi.fn();
    const { result } = renderHook(() => useTfsScenarioMenuItem(close));

    result.current.onClick?.({} as never);

    expect(close).toHaveBeenCalled();
    expect(mocks.createTfsScenarioModal).toHaveBeenCalledWith(
      expect.objectContaining({ initial: { project: 'RSMP', workItemId: 42 } }),
    );
  });

  it('attaches the picked User Story to the composer that opened it', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    result.current.onClick?.({} as never);
    const { onPicked } = mocks.createTfsScenarioModal.mock.calls[0][0];
    const selection = { id: 42, title: '登录失败' };
    onPicked(selection);

    expect(mocks.addChatContextSelection).toHaveBeenCalledWith({
      contextKey: 'project:prj_1',
      selection,
    });
  });

  // A composer without a context key has nowhere to attach the selection, so it
  // must not open a picker whose confirm would silently do nothing.
  it('stays inert when the composer has no context key', () => {
    mocks.contextSelectionKey = undefined;
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    result.current.onClick?.({} as never);

    expect(mocks.createTfsScenarioModal).not.toHaveBeenCalled();
  });
});
