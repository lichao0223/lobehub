import debug from 'debug';

import { DeviceModel } from '@/database/models/device';
import type { LobeChatDatabase } from '@/database/type';

import { resolveGitHubPatToken } from './pat';

const log = debug('lobe-server:scm:github-pat-device');

/**
 * The caller's Personal access token, when a device command may carry it, and
 * `null` otherwise.
 *
 * Skipped for a workspace device: a shared machine's commands can be inspected
 * by whoever else uses it, so a personal token never reaches one — the same
 * boundary the TFS device credentials keep.
 *
 * Never throws; a lookup that fails leaves the command exactly as it was.
 */
export const resolveGitHubPatDeviceToken = async (params: {
  db: LobeChatDatabase;
  deviceId: string;
  deviceWorkspaceId?: string;
  userId: string;
}): Promise<string | null> => {
  if (params.deviceWorkspaceId) return null;

  try {
    if (
      !(await new DeviceModel(params.db, params.userId).findPersonalByDeviceId(params.deviceId))
    ) {
      return null;
    }
    return await resolveGitHubPatToken({ db: params.db, userId: params.userId });
  } catch (error) {
    log('could not resolve a GitHub PAT for the device: %s', (error as Error)?.name ?? 'unknown');
    return null;
  }
};
