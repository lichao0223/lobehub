import type { SkillHubInstallResult } from '@lobechat/types';
import { toast } from '@lobehub/ui';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { skillHubService } from '@/services/skillHub';
import { useToolStore } from '@/store/tool';

/** The server answers CONFLICT when the skill is already installed without `overwrite`. */
export const isSkillHubConflict = (error: unknown): boolean =>
  (error as { data?: { code?: string } } | undefined)?.data?.code === 'CONFLICT';

/** A tRPC error carries the server's readable reason; anything else falls back to generic copy. */
export const getSkillHubErrorMessage = (error: unknown): string | undefined => {
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' && message.trim() ? message : undefined;
};

export interface InstallSkillParams {
  overwrite?: boolean;
  version?: string;
}

/**
 * Installs one registry skill into the caller's skill library.
 *
 * The mutation reports every outcome through a toast and resolves to
 * `undefined` on failure, so the detail panel never has to own error copy. The
 * installed list is refreshed after both success and a conflict, because a
 * conflict means the panel's "installed" flag was stale.
 */
export const useSkillHubInstall = (slug: string) => {
  const { t } = useTranslation('setting');
  const refreshAgentSkills = useToolStore((s) => s.refreshAgentSkills);
  const [installing, setInstalling] = useState(false);

  const install = useCallback(
    async ({ overwrite, version }: InstallSkillParams = {}): Promise<
      SkillHubInstallResult | undefined
    > => {
      setInstalling(true);
      try {
        const result = await skillHubService.installSkill({ overwrite, slug, version });
        if (!result) {
          toast.error(t('skillStore.skillHub.installFailed'));
          return undefined;
        }

        // A stale list must not undo a successful install, so a failed refresh
        // is swallowed: the next mount of the store lists the skill anyway.
        await refreshAgentSkills().catch(() => {});
        toast.success(
          t(
            result.status === 'updated'
              ? 'skillStore.skillHub.installUpdated'
              : 'skillStore.skillHub.installSuccess',
            { name: result.name },
          ),
        );
        return result;
      } catch (error) {
        if (isSkillHubConflict(error)) {
          await refreshAgentSkills().catch(() => {});
          toast.error(t('skillStore.skillHub.alreadyInstalled'));
        } else {
          toast.error(getSkillHubErrorMessage(error) ?? t('skillStore.skillHub.installFailed'));
        }
        return undefined;
      } finally {
        setInstalling(false);
      }
    },
    [refreshAgentSkills, slug, t],
  );

  return { install, installing };
};
