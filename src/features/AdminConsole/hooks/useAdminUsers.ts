import type {
  AdminUserListParams,
  AdminUserListResult,
  AdminWorkspaceMemberCandidate,
} from '@lobechat/types';

import { useClientDataSWR } from '@/libs/swr';
import { adminConsoleService } from '@/services/adminConsole';

export const ADMIN_CONSOLE_USERS_KEY = 'admin-console-users';
export const ADMIN_CONSOLE_USERS_BY_IDS_KEY = 'admin-console-users-by-ids';

export const useAdminUsers = (params: AdminUserListParams) =>
  useClientDataSWR<AdminUserListResult>([ADMIN_CONSOLE_USERS_KEY, params], () =>
    adminConsoleService.listUsers(params),
  );

/**
 * Resolve a list of user ids (the feature-gate exception list stores ids only)
 * to identities. An empty list never reaches the server.
 */
export const useAdminUsersByIds = (ids: string[]) =>
  useClientDataSWR<AdminWorkspaceMemberCandidate[]>(
    ids.length === 0 ? null : [ADMIN_CONSOLE_USERS_BY_IDS_KEY, ids],
    () => adminConsoleService.getUsersByIds(ids),
  );
