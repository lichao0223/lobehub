import { LocalSystemApiName, LocalSystemIdentifier } from '@lobechat/builtin-tool-local-system';
import type { LobeChatDatabase } from '@lobechat/database';
import debug from 'debug';

import { resolveGitProxy } from '@/business/server/adminConsole/networkProxy';
import { canCarryPersonalCredential } from '@/server/services/deviceCredentialPolicy';
import { executeAuthorizedDeviceToolCall } from '@/server/services/deviceGateway/authorizedToolCall';
import { resolveSandboxInitialization } from '@/server/services/sandbox/session';

import { buildGitHubDeviceCheckout, isGitHubRepositoryUrl } from './deviceCheckoutCommand';
import { resolveGitHubPatToken } from './pat';

const log = debug('lobe-server:scm:github-device-checkout');

export interface GitHubDeviceCheckoutResult {
  /**
   * The run declares at least one GitHub source, so this checkout owns the
   * credential decision for the run: either it released a token after a
   * successful checkout, or it deliberately released none and said why. When
   * false, the run has no GitHub repository at all and the runtime keeps the
   * per-command lookup it had before.
   */
  handled: boolean;
  /** Readable report, prepended to the first device tool result. */
  report?: string;
}

/**
 * Checks a run's GitHub sources out on the device ONCE, with the caller's
 * Personal access token, instead of leaving `GITHUB_TOKEN` in the environment
 * of every command the run executes.
 *
 * Mirrors `initializeTfsDeviceCheckout`: resolve the environment's sources,
 * verify the device may carry a personal credential
 * (`canCarryPersonalCredential`), run one clone, then hand the run the
 * credential config LATER commands need — which is only ever the one for
 * `git push`/`fetch` on this repository. A run whose checkout fails, or that
 * has no GitHub source, never receives the token through this path.
 *
 * Residual surface, accepted deliberately: after a successful checkout the
 * credential helper and `GITHUB_TOKEN` still accompany the run's later
 * commands, because push must keep working on a machine with no GitHub App and
 * no ambient credential manager. The exposure is now bounded to a run that
 * actually declared a GitHub repository and passed a successful checkout,
 * instead of every command of every run by a token holder. Closing it fully
 * needs per-run OS isolation, which the device does not have.
 *
 * Never throws: a failed lookup or checkout leaves the command untouched and
 * reports why, which is the only place the agent learns it.
 */
export const initializeGitHubDeviceCheckout = async (params: {
  cwd?: string;
  db: LobeChatDatabase;
  deviceId: string;
  deviceWorkspaceId?: string;
  operationId?: string;
  /** Receives the token after a successful checkout, for the rest of the run. */
  onCredential?: (token: string) => void;
  topicId: string;
  userId: string;
  workspaceId?: string;
}): Promise<GitHubDeviceCheckoutResult> => {
  // A read the deployment cannot answer means there is no source to check out,
  // not that the whole device dispatch should fail.
  const init = await resolveSandboxInitialization({
    serverDB: params.db,
    topicId: params.topicId,
    userId: params.userId,
    workspaceId: params.workspaceId,
    sharedDrive: false,
    useProjectDefault: true,
  }).catch((error) => {
    log('GitHub checkout: resolveSandboxInitialization failed: %O', error);
    return undefined;
  });
  const sources = (init?.sources ?? []).filter((source) => isGitHubRepositoryUrl(source.url));
  if (sources.length === 0) return { handled: false };

  if (!params.cwd)
    return {
      handled: true,
      report:
        'GitHub checkout skipped: no working folder is bound to this run on the device, so the repository was not cloned and no GitHub credentials were injected. Choose a working folder in the execution device switcher.',
    };

  let allowed = false;
  try {
    allowed = await canCarryPersonalCredential({
      db: params.db,
      deviceId: params.deviceId,
      deviceWorkspaceId: params.deviceWorkspaceId,
      userId: params.userId,
    });
  } catch (error) {
    log('GitHub checkout: device credential policy failed: %O', error);
  }
  if (!allowed)
    return {
      handled: true,
      report:
        'GitHub checkout: your personal credentials may only be sent to your own device or to a machine shared with the workspace. This machine is neither, so the repository was not cloned with your token. Use the machine’s own credentials or choose another device.',
    };

  const token = await resolveGitHubPatToken({ db: params.db, userId: params.userId });
  if (!token)
    return {
      handled: true,
      report:
        'GitHub checkout: connect your GitHub personal access token in Settings > Integrations, then send again. The repository was not cloned.',
    };

  try {
    // This checkout is a GitHub clone, so it leaves through the deployment's
    // proxy when one is configured. Read here rather than passed in: the
    // checkout is the first device command of a run, and the caller has no
    // business knowing about the proxy.
    const proxy = await resolveGitProxy(params.db).catch(() => null);
    const checkout = buildGitHubDeviceCheckout({ proxy, sources, token });
    const result = await executeAuthorizedDeviceToolCall(
      params.db,
      {
        deviceId: params.deviceId,
        operationId: params.operationId,
        userId: params.userId,
        // An admin-shared machine is reachable only through the workspace's
        // gateway pool; addressing the personal pool would miss it.
        workspaceId: params.deviceWorkspaceId,
      },
      {
        identifier: LocalSystemIdentifier,
        apiName: LocalSystemApiName.runCommand,
        arguments: JSON.stringify({ ...checkout, cwd: params.cwd, timeout: 600_000 }),
      },
      610_000,
    );
    // The credential is released only after the checkout the server performed
    // actually succeeded — the same rule the TFS checkout follows.
    if (result.success) params.onCredential?.(token);
    const content = result.content.split(token).join('[redacted]');
    return { handled: true, report: `GitHub checkout: ${content}` };
  } catch {
    return {
      handled: true,
      report:
        'GitHub checkout failed. Check device connectivity and the token’s access to the repository; existing files were preserved.',
    };
  }
};
