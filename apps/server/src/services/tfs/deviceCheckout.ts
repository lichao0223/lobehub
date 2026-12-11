import { LocalSystemApiName, LocalSystemIdentifier } from '@lobechat/builtin-tool-local-system';
import type { LobeChatDatabase } from '@lobechat/database';
import { parseTfsRepository } from '@lobechat/utils/tfs';
import debug from 'debug';

import { canCarryPersonalCredential } from '@/server/services/deviceCredentialPolicy';
import { executeAuthorizedDeviceToolCall } from '@/server/services/deviceGateway/authorizedToolCall';
import { resolveSandboxInitialization } from '@/server/services/sandbox/session';

import { buildTfsDeviceCheckout } from './deviceCheckoutCommand';
import { tfsGitCredentialConfig } from './gitCommand';

const log = debug('lobe-server:tfs-device-checkout');

export type TfsDeviceGitConfig = [string, string][];

/**
 * Initializes a TFS checkout on the device with the caller's own credential.
 *
 * The device verdict is `canCarryPersonalCredential` — the same function the
 * GitHub PAT path uses: the caller's personal device, or a machine an
 * administrator shared into the workspace (where every run works in its own
 * worktree, so the credential never lands in a shared checkout). A machine a
 * member shared stays refused.
 */
export const initializeTfsDeviceCheckout = async (params: {
  cwd?: string;
  db: LobeChatDatabase;
  deviceId: string;
  deviceWorkspaceId?: string;
  operationId?: string;
  topicId: string;
  userId: string;
  workspaceId?: string;
  /** Receives the temporary config after a successful checkout for the same run. */
  onCredential?: (config: TfsDeviceGitConfig) => void;
}): Promise<string | undefined> => {
  // A read the deployment cannot answer (an unseeded project row, a table it
  // does not have) means there is no TFS source to check out, not that the whole
  // device dispatch should fail.
  const init = await resolveSandboxInitialization({
    serverDB: params.db,
    topicId: params.topicId,
    userId: params.userId,
    workspaceId: params.workspaceId,
    sharedDrive: false,
    useProjectDefault: true,
  }).catch((error) => {
    log('TFS checkout: resolveSandboxInitialization failed: %O', error);
    return undefined;
  });
  if (!init?.sources.some((source) => parseTfsRepository(source.url))) return;
  if (!params.cwd)
    return 'TFS checkout skipped: no working folder is bound to this run on the device, so no TFS push credentials were injected. Choose a working folder in the execution device switcher, or register this project folder on the device as a project runner.';
  if (
    !(await canCarryPersonalCredential({
      db: params.db,
      deviceId: params.deviceId,
      deviceWorkspaceId: params.deviceWorkspaceId,
      userId: params.userId,
    }))
  )
    return 'TFS checkout: your personal credentials may only be sent to your own device or to a machine an administrator shared with the workspace. This machine is neither. Use its own Git credential manager or choose another device.';
  if (init.authorizationError || !init.cloneCredential || !('tfs' in init.cloneCredential))
    return 'TFS checkout: reconnect your personal TFS account in Settings > Integrations.';
  const credential = init.cloneCredential;
  try {
    const checkout = buildTfsDeviceCheckout({ credential, sources: init.sources });
    const result = await executeAuthorizedDeviceToolCall(
      params.db,
      {
        deviceId: params.deviceId,
        operationId: params.operationId,
        userId: params.userId,
        // A machine an administrator shared is reachable only through the
        // workspace's gateway pool; addressing the personal pool would miss it.
        workspaceId: params.deviceWorkspaceId,
      },
      {
        identifier: LocalSystemIdentifier,
        apiName: LocalSystemApiName.runCommand,
        arguments: JSON.stringify({ ...checkout, cwd: params.cwd, timeout: 600_000 }),
      },
      610_000,
    );
    if (result.success) params.onCredential?.(tfsGitCredentialConfig(credential));
    // Device result state can contain the request's environment; only return scrubbed text.
    const content = result.content.split(credential.tfs.secret).join('[redacted]');
    return `TFS checkout: ${content}`;
  } catch {
    return 'TFS checkout failed. Check device connectivity and your personal TFS permissions; existing files were preserved.';
  }
};
