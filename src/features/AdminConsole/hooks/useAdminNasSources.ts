import type { NasSourceItemView } from '@lobechat/types';

import { useClientDataSWR } from '@/libs/swr';

import { nasSourcesService } from '../NasSources/service';

export const ADMIN_CONSOLE_NAS_SOURCES_KEY = 'admin-console-nas-sources';

export const useAdminNasSources = () =>
  useClientDataSWR<NasSourceItemView[]>([ADMIN_CONSOLE_NAS_SOURCES_KEY], () =>
    nasSourcesService.list(),
  );
