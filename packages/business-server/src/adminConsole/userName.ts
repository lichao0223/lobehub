import { UserModel } from '@/database/models/user';
import type { LobeChatDatabase } from '@/database/type';

/**
 * `admin_console_settings.updated_by` stores a user id, but the admin pages show
 * it to a human. Resolve it at the read boundary; a deleted account keeps its id
 * so the line never goes blank.
 */
export const resolveUpdatedByName = async (
  db: LobeChatDatabase,
  userId: string | null,
): Promise<string | null> => {
  if (!userId) return null;

  const [user] = await UserModel.getDisplayInfoByIds(db, [userId]);

  return user?.fullName || user?.username || userId;
};
