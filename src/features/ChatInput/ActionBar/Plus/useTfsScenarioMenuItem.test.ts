import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useFileStore } from '@/store/file';

import { useTfsScenarioMenuItem } from './useTfsScenarioMenuItem';

const CONTEXT_KEY = 'main_agent-1';

const createTfsScenarioModal = vi.fn();

vi.mock('@/features/Tfs/TfsScenarioModal', () => ({
  createTfsScenarioModal: (options: unknown) => createTfsScenarioModal(options),
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
// The composer store is a React context store; the hook only reads its key.
vi.mock('../../store', () => ({
  useChatInputStore: <T>(selector: (state: { contextSelectionKey: string }) => T): T =>
    selector({ contextSelectionKey: CONTEXT_KEY }),
}));

const image = {
  file: { name: 'shot.png', size: 0, type: 'image/png' } as File,
  fileType: 'image/png',
  fileUrl: '/f/file-1',
  id: 'file-1',
  previewUrl: '/f/file-1',
  status: 'success' as const,
};

beforeEach(() => {
  createTfsScenarioModal.mockReset();
  useFileStore.setState({ chatContextSelectionsByContext: {}, chatUploadFileListByContext: {} });
});

describe('useTfsScenarioMenuItem', () => {
  it('puts a picked story image into the composer attachments, not only its text', () => {
    const { result } = renderHook(() => useTfsScenarioMenuItem(vi.fn()));

    act(() => result.current.onClick());
    const { onPicked } = createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, images: unknown[]) => void;
    };
    act(() => onPicked({ id: 'tfs-story-1', type: 'text' }, [image]));

    // The image only reaches the model through `fileIds`, which the send reads off
    // this list; the text selection cannot carry it.
    expect(useFileStore.getState().chatUploadFileListByContext[CONTEXT_KEY]).toEqual([image]);
    expect(useFileStore.getState().chatContextSelectionsByContext[CONTEXT_KEY]).toHaveLength(1);
  });
});
