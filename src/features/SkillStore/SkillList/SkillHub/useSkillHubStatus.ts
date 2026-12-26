import type { SkillHubStatus } from '@lobechat/types';

import { useClientDataSWR } from '@/libs/swr';
import { skillHubService } from '@/services/skillHub';

export const SKILLHUB_STATUS_KEY = 'skillHub/status';

/**
 * Env gate of the SkillHub tab.
 *
 * The server answers `enabled: false` when neither `SKILLHUB_*` variable is
 * set, and a failed request must hide the tab rather than break the store, so
 * anything short of a confirmed `true` reads as off.
 */
export const useSkillHubStatus = () => {
  const { data, error, isLoading } = useClientDataSWR<SkillHubStatus | undefined>(
    SKILLHUB_STATUS_KEY,
    () => skillHubService.getStatus(),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  return {
    enabled: !error && data?.enabled === true,
    isLoading,
    siteUrl: data?.siteUrl,
  };
};
