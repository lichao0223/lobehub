import type { SkillHubSkillDetail } from '@lobechat/types';
import { useCallback } from 'react';

import { useClientDataSWR } from '@/libs/swr';
import { skillHubService } from '@/services/skillHub';

/**
 * Detail of one registry skill at one version (the latest when `version` is
 * omitted). The server returns the resolved version, so a stale version in the
 * URL still paints the skill instead of an error page.
 */
export const useSkillHubDetail = (slug: string, version?: string) => {
  const { data, error, isLoading, mutate } = useClientDataSWR<SkillHubSkillDetail | undefined>(
    ['skillHub/detail', slug, version ?? 'latest'],
    () => skillHubService.getSkillDetail({ slug, version }),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  const retry = useCallback(() => {
    void mutate();
  }, [mutate]);

  return { data, error, isLoading, retry };
};
