import debug from 'debug';

import type { LobeChatDatabase } from '@/database/type';
import { canCarryPersonalCredential } from '@/server/services/deviceCredentialPolicy';

import { resolveGitHubPatToken } from './pat';

const log = debug('lobe-server:scm:github-pat-device');

/**
 * The caller's Personal access token, when a device command may carry it, and
 * `null` otherwise.
 *
 * Whether a device may carry a personal credential at all — the caller's own
 * personal device, or a machine an administrator shared into the workspace —
 * is decided in one place, `canCarryPersonalCredential`. This function only
 * resolves the token and keeps the device paths from failing a command: a
 * lookup that throws leaves the command exactly as it was.
 */
export const resolveGitHubPatDeviceToken = async (params: {
  db: LobeChatDatabase;
  deviceId: string;
  deviceWorkspaceId?: string;
  userId: string;
}): Promise<string | null> => {
  try {
    if (!(await canCarryPersonalCredential(params))) return null;
    return await resolveGitHubPatToken({ db: params.db, userId: params.userId });
  } catch (error) {
    log('could not resolve a GitHub PAT for the device: %s', (error as Error)?.name ?? 'unknown');
    return null;
  }
};
