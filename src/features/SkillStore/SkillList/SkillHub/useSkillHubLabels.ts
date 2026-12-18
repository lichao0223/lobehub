import type { SkillHubLabel } from '@lobechat/types';

import { useClientDataSWR } from '@/libs/swr';
import { skillHubService } from '@/services/skillHub';

export const SKILLHUB_LABELS_KEY = 'skillHub/labels';

/**
 * Labels published on the registry, for the list's filter. A failed label
 * request degrades to "no filter chips" instead of an error over the list.
 */
export const useSkillHubLabels = (): SkillHubLabel[] => {
  const { data, error } = useClientDataSWR<{ items: SkillHubLabel[] } | undefined>(
    SKILLHUB_LABELS_KEY,
    () => skillHubService.listLabels(),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  if (error) return [];
  return data?.items ?? [];
};
