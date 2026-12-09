import type { AdminConsoleTaskTemplateConfigView } from '@lobechat/types';

import { mutate, useClientDataSWR } from '@/libs/swr';
import { adminConsoleService } from '@/services/adminConsole';

export const ADMIN_CONSOLE_TASK_TEMPLATES_KEY = 'admin-console-task-templates';

export const useAdminTaskTemplateConfig = () =>
  useClientDataSWR<AdminConsoleTaskTemplateConfigView>([ADMIN_CONSOLE_TASK_TEMPLATES_KEY], () =>
    adminConsoleService.getTaskTemplateConfig(),
  );

/** Paint the version the server just wrote. */
export const refreshAdminTaskTemplateConfig = () => mutate([ADMIN_CONSOLE_TASK_TEMPLATES_KEY]);
