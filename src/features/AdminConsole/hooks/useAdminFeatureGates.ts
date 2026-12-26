import type { AdminConsoleFeatureGatesConfigView } from '@lobechat/types';

import { useClientDataSWR } from '@/libs/swr';
import { adminConsoleService } from '@/services/adminConsole';

export const ADMIN_CONSOLE_FEATURE_GATES_KEY = 'admin-console-feature-gates';

export const useAdminFeatureGates = () =>
  useClientDataSWR<AdminConsoleFeatureGatesConfigView>([ADMIN_CONSOLE_FEATURE_GATES_KEY], () =>
    adminConsoleService.getFeatureGatesConfig(),
  );
