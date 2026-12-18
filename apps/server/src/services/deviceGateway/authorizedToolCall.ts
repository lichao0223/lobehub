import type { LobeChatDatabase } from '@lobechat/database';
import type {
  DeviceToolCallResult,
  GatewayToolCallCompletion,
} from '@lobechat/device-gateway-client';
import type { DeviceClient } from '@lobechat/types';

import { resolveDevicePrincipalWorkspaceId } from './devicePrincipal';
import { resolveDeviceDispatchAuthorizationFailure } from './dispatchAuthorization';
import { deviceGateway } from './index';

/**
 * Executes a device tool call after a last-moment workspace registry check.
 *
 * Use when:
 * - An Agent runtime dispatches new work to its active device
 *
 * Expects:
 * - `workspaceId`, when present, is the same principal used during target selection
 *
 * Returns:
 * - The Gateway result, or immediate structured `DEVICE_NOT_FOUND` after Unshare
 */
export const executeAuthorizedDeviceToolCall = async (
  serverDB: LobeChatDatabase | undefined,
  params: {
    /** Device clients that may serve the call; see `deviceGateway.executeToolCall`. */
    clientKinds?: DeviceClient[];
    /** Lets the device report this call's final result later; see `buildShellCompletion`. */
    completion?: GatewayToolCallCompletion;
    deviceId: string;
    operationId?: string;
    userId: string;
    workspaceId?: string;
  },
  toolCall: { apiName: string; arguments: string; identifier: string },
  timeout?: number,
): Promise<DeviceToolCallResult> => {
  // ROOT CAUSE (observed live, T-348):
  //
  // A machine shared INTO a workspace has only a `workspace:<id>` gateway
  // connection — it has none under the caller's personal principal. A personal
  // run (a personal project, no workspaceId) that reaches such a device used to
  // address it as `(userId, deviceId)`, where the gateway has no socket to
  // deliver to and does not fail fast: every call waited for the delivery
  // timeout and then answered DEVICE_OFFLINE, which reads as "the command hung".
  //
  // Resolve the enrollment the caller may actually use, with the same rule
  // device reads admit rows by (`pickPersonalScopeEnrollment`, through
  // `findEnrollmentsWithCallerRole`), so the call goes to the principal that
  // holds the socket. A personal device answers `undefined` and keeps the
  // personal path byte-identical. A failed lookup also stays personal rather
  // than turning a working personal dispatch into an error.
  const workspaceId =
    params.workspaceId ??
    (serverDB
      ? await resolveDevicePrincipalWorkspaceId({
          db: serverDB,
          deviceId: params.deviceId,
          userId: params.userId,
        }).catch(() => undefined)
      : undefined);

  const errorData = await resolveDeviceDispatchAuthorizationFailure(
    serverDB,
    params.userId,
    params.deviceId,
    workspaceId,
  );
  if (errorData) {
    return {
      content: 'The workspace device is no longer registered or visible for this run.',
      error: 'DEVICE_NOT_FOUND',
      errorData,
      success: false,
    };
  }

  return deviceGateway.executeToolCall({ ...params, workspaceId }, toolCall, timeout);
};
