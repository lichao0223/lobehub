import { act, renderHook } from '@testing-library/react';
import { SquareKanban } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useFileStore } from '@/store/file';
import { useUserStore } from '@/store/user';

import { useTfsScenarioMenuItem } from './useTfsScenarioMenuItem';

const mocks = vi.hoisted(() => ({
  contextSelectionKey: 'project:prj_1' as string | undefined,
  createTfsScenarioModal: vi.fn(),
}));

vi.mock('@/features/Tfs/TfsScenarioModal', () => ({
  createTfsScenarioModal: (options: unknown) => mocks.createTfsScenarioModal(options),
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
// The composer store is a React context store; the hook only reads its key.
vi.mock('../../store', () => ({
  useChatInputStore: <T>(selector: (state: { contextSelectionKey?: string }) => T): T =>
    selector({ contextSelectionKey: mocks.contextSelectionKey }),
}));

const CONTEXT_KEY = 'project:prj_1';

const image = {
  file: { name: 'shot.png', size: 0, type: 'image/png' } as File,
  fileType: 'image/png',
  fileUrl: '/f/file-1',
  id: 'file-1',
  previewUrl: '/f/file-1',
  status: 'success' as const,
};

const documentFile = {
  file: { name: '需求说明.pdf', size: 0, type: 'application/pdf' } as File,
  fileType: 'application/pdf',
  fileUrl: '/f/file-doc',
  id: 'file-doc',
  status: 'success' as const,
};

const pick = (images: unknown[] = []) => {
  const { onPicked } = mocks.createTfsScenarioModal.mock.calls[0][0] as {
    onPicked: (selection: unknown, images: unknown[]) => void;
  };
  act(() => onPicked({ id: 'tfs-story-1', type: 'text' }, images));
};

beforeEach(() => {
  mocks.createTfsScenarioModal.mockReset();
  mocks.contextSelectionKey = CONTEXT_KEY;
  useFileStore.setState({ chatContextSelectionsByContext: {}, chatUploadFileListByContext: {} });
  useUserStore.setState({ preference: {} });
});

describe('useTfsScenarioMenuItem', () => {
  // ROOT CAUSE of the missing home entry: the project Home composer only rendered
  // `FileUpload`, whose rows were the three upload entries. This is the row it appends.
  it('offers the TFS scenario row under the key the composer menu asserts', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    expect(result.current).toMatchObject({ key: 'tfs-scenario', label: 'tfsScenario.menu' });
  });

  /**
   * @example Every composer menu showed 「引入 TFS 情景」 with a blank icon slot.
   * `@lobehub/ui` renders `item.icon` itself (`renderIcon` → `<Icon icon={…} />`),
   * which only understands a component, not an icon-name string.
   */
  it('ships a renderable icon component, not an icon-name string', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    expect(typeof result.current.icon).not.toBe('string');
    expect(result.current.icon).toBe(SquareKanban);
  });

  it('closes the menu and opens the picker with only the remembered project', () => {
    useUserStore.setState({ preference: { tfsScenario: { project: 'RSMP' } } });
    const close = vi.fn();
    const { result } = renderHook(() => useTfsScenarioMenuItem(close));

    act(() => result.current.onClick());

    expect(close).toHaveBeenCalled();
    // The User Story is never restored: a remembered id would arrive as a bare
    // number before the project's story list has loaded.
    const { initial } = mocks.createTfsScenarioModal.mock.calls[0][0] as { initial: object };
    expect(initial).toEqual({ project: 'RSMP' });
  });

  it('attaches the picked User Story to the composer that opened it', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    act(() => result.current.onClick());
    pick();

    expect(useFileStore.getState().chatContextSelectionsByContext[CONTEXT_KEY]).toHaveLength(1);
  });

  it('puts a picked story image into the composer attachments, not only its text', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    act(() => result.current.onClick());
    pick([image]);

    // The image only reaches the model through `fileIds`, which the send reads off
    // this list; the text selection cannot carry it.
    expect(useFileStore.getState().chatUploadFileListByContext[CONTEXT_KEY]).toEqual([image]);
  });

  it('puts a picked story document into the composer attachments too', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    act(() => result.current.onClick());
    pick([documentFile]);

    // A document has no other way in: its text is not inlined in the selection,
    // so `fileIds` (read off this list) is what gets it parsed for the turn.
    expect(useFileStore.getState().chatUploadFileListByContext[CONTEXT_KEY]).toEqual([
      documentFile,
    ]);
  });

  // A composer without a context key has nowhere to attach the selection, so it
  // must not open a picker whose confirm would silently do nothing.
  it('stays inert when the composer has no context key', () => {
    mocks.contextSelectionKey = undefined;
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    act(() => result.current.onClick());

    expect(mocks.createTfsScenarioModal).not.toHaveBeenCalled();
  });
});
