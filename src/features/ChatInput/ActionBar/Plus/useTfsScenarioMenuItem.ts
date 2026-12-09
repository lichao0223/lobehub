'use client';

import { type MenuItemType } from '@lobehub/ui';
import { SquareKanban } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { createTfsScenarioModal } from '@/features/Tfs/TfsScenarioModal';
import { useFileStore } from '@/store/file';
import { useUserStore } from '@/store/user';

import { useChatInputStore } from '../../store';

/**
 * The composer's route into TFS: pick a project and one of its User Stories,
 * then attach it as a context selection for this turn. Its files — documents as
 * well as images — land in the composer's own attachment list, because that is
 * the only channel that reaches the model as attachments (`fileIds`): an image
 * becomes an image part, a document is parsed and previewed by the send path.
 * The last choice is remembered per user.
 */
export const useTfsScenarioMenuItem = (close: () => void) => {
  const { t } = useTranslation('chat');
  const contextKey = useChatInputStore((s) => s.contextSelectionKey);
  const tfsScenario = useUserStore((s) => s.preference.tfsScenario);

  return {
    icon: SquareKanban,
    key: 'tfs-scenario',
    label: t('tfsScenario.menu'),
    onClick: () => {
      close();
      if (!contextKey) return;
      createTfsScenarioModal({
        initial: tfsScenario,
        onPicked: (selection, files) => {
          const store = useFileStore.getState();
          store.addChatContextSelection({ contextKey, selection });
          // A second pick of the same story must not add a duplicate chip: removing
          // one of the pair would delete the file row the other still points at.
          const known = new Set(
            (store.chatUploadFileListByContext[contextKey] ?? []).map((file) => file.id),
          );
          const fresh = files.filter((file) => !known.has(file.id));
          if (fresh.length > 0)
            store.dispatchChatUploadFileList(contextKey, { files: fresh, type: 'addFiles' });
        },
      });
    },
  } satisfies MenuItemType;
};
