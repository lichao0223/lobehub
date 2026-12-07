import type { LobeChatDatabase } from '@lobechat/database';
import { pickPersonalScopeEnrollment } from '@lobechat/database';

import { DeviceModel } from '@/database/models/device';

/**
 * The workspace principal that owns a `deviceId`'s connection, when the caller
 * is in their PERSONAL context and the machine is shared to one of their
 * workspaces.
 *
 * A shared machine has no personal connection — only a `workspace:<id>` one — so
 * a gateway RPC addressed as `personal` never reaches it. Callers in a workspace
 * context keep their own id and never call this. `undefined` means "stay
 * personal" (the caller's own personal row wins, or the id is not theirs);
 * the caller's own authorization check decides whether that is allowed.
 *
 * Selection is `pickPersonalScopeEnrollment`, the same rule `deviceScopeWhere`
 * admits device rows with, so a device the server can read is also one it can
 * address.
 */
export const resolveDevicePrincipalWorkspaceId = async (params: {
  db: LobeChatDatabase;
  deviceId: string;
  userId: string;
}): Promise<string | undefined> => {
  const rows = await new DeviceModel(params.db, params.userId).findEnrollmentsWithCallerRole(
    params.deviceId,
  );
  if (rows.some((row) => !row.workspaceId && row.userId === params.userId)) return undefined;
  return pickPersonalScopeEnrollment(rows, params.userId)?.workspaceId ?? undefined;
};
