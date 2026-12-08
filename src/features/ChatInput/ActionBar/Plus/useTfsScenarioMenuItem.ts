'use client';

import { type MenuItemType } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { createTfsScenarioModal } from '@/features/Tfs/TfsScenarioModal';
import { useFileStore } from '@/store/file';
import { useUserStore } from '@/store/user';

import { useChatInputStore } from '../../store';

/**
 * The composer's route into TFS: pick a project and one of its User Stories,
 * then attach it as a context selection for this turn. The last choice is
 * remembered per user.
 */
export const useTfsScenarioMenuItem = (close: () => void) => {
  const { t } = useTranslation('chat');
  const contextKey = useChatInputStore((s) => s.contextSelectionKey);
  const tfsScenario = useUserStore((s) => s.preference.tfsScenario);

  return {
    icon: 'lucide:square-kanban',
    key: 'tfs-scenario',
    label: t('tfsScenario.menu'),
    onClick: () => {
      close();
      if (!contextKey) return;
      createTfsScenarioModal({
        initial: tfsScenario,
        onPicked: (selection) => {
          useFileStore.getState().addChatContextSelection({ contextKey, selection });
        },
      });
    },
  } satisfies MenuItemType;
};
