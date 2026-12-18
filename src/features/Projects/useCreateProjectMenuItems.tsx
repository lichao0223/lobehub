'use client';

import { Github } from '@lobehub/icons';
import type { DropdownItem } from '@lobehub/ui';
import { GitBranchIcon, PlusIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { openCreateProjectFromGithubModal } from './CreateFromGithub';
import { openCreateProjectModal } from './CreateProjectModal';

/**
 * The three ways to start a project — blank, from GitHub, from TFS — shared by
 * every create entry so the sidebar and the projects page offer the same ones.
 */
export const useCreateProjectMenuItems = (): DropdownItem[] => {
  const { t } = useTranslation('project');

  return useMemo<DropdownItem[]>(
    () => [
      {
        icon: PlusIcon,
        key: 'blank',
        label: t('create.blank'),
        onClick: () => openCreateProjectModal(),
      },
      {
        // A filled brand mark: as a component, the menu's Icon wrapper would paint it with
        // `fill: transparent` (stroke-icon styling) and leave the slot empty.
        icon: <Github aria-hidden size="1em" />,
        key: 'github',
        label: t('create.fromGithub'),
        onClick: () => openCreateProjectFromGithubModal(),
      },
      {
        // TFS is an enterprise Git server and carries no brand mark upstream, so it reuses
        // the same branch glyph as the TFS integration instead of the generic plus.
        icon: GitBranchIcon,
        key: 'tfs',
        label: t('create.fromTfs'),
        onClick: () => openCreateProjectFromGithubModal('tfs'),
      },
    ],
    [t],
  );
};

export default useCreateProjectMenuItems;
