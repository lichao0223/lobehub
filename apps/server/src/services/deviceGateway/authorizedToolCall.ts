import type { LobeChatDatabase } from '@lobechat/database';
import type {
  DeviceToolCallResult,
  GatewayToolCallCompletion,
} from '@lobechat/device-gateway-client';
import { type DeviceClient, isManagedCloudDevice } from '@lobechat/types';

import { managedDeviceProvider } from '@/business/server/managedDevice';
import { DeviceModel } from '@/database/models/device';

import { resolveDevicePrincipalWorkspaceId } from './devicePrincipal';
import { resolveDeviceDispatchAuthorizationFailure } from './dispatchAuthorization';
import { deviceGateway } from './index';
import {
  type DeviceVisitor,
  fenceToolCall,
  resolveVisitorDeviceRoute,
  VISITOR_DEVICE_REFUSED,
  VISITOR_FENCE_OUTDATED,
} from './visitorRoute';

const refusedForVisitor = (content: string): DeviceToolCallResult => ({
  content,
  error: 'SHARE_GATE_BLOCKED',
  success: false,
});

/**
 * Executes a device tool call after a last-moment workspace registry check. A
 * share visitor's call runs behind the device's visitor fence, or is refused
 * (`resolveVisitorDeviceRoute`).
 *
 * Use when:
 * - An Agent runtime dispatches new work to its active device
 *
 * Expects:
 * - `workspaceId`, when present, is the same principal used during target selection
 * - A run passes its `agentShareVisitor` as `visitor`; only calls no run makes may omit it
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
    /** The share visitor this run is for (`context.agentShareVisitor`). */
    visitor?: DeviceVisitor;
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

  // The resolved principal rides on the dispatch target, so a shared machine
  // reached from a personal run still addresses the socket that holds it.
  const { visitor, ...rest } = params;
  const target = { ...rest, workspaceId };
  const route = await resolveVisitorDeviceRoute(serverDB, target, visitor);
  if (route.kind === 'refused') return refusedForVisitor(route.message);

  let managedWorkspaceDevice = false;
  if (
    !visitor &&
    target.workspaceId &&
    serverDB &&
    (managedDeviceProvider.assertMemberAccess || managedDeviceProvider.recordMemberActivity)
  ) {
    const row = await new DeviceModel(
      serverDB,
      target.userId,
      target.workspaceId,
    ).findWorkspaceDeviceById(target.deviceId);
    managedWorkspaceDevice = !!row && isManagedCloudDevice(row);

    if (managedWorkspaceDevice && managedDeviceProvider.assertMemberAccess) {
      try {
        await managedDeviceProvider.assertMemberAccess(
          { userId: target.userId, workspaceId: target.workspaceId },
          target.deviceId,
        );
      } catch (error) {
        return {
          content: error instanceof Error ? error.message : 'Cloud device access denied.',
          error: 'MANAGED_DEVICE_ACCESS_DENIED',
          success: false,
        };
      }
    }
  }

  const startedAt = Date.now();
  try {
    if (route.kind === 'plain')
      return await deviceGateway.executeToolCall(target, toolCall, timeout);

    const fenced = fenceToolCall(route.fence, toolCall);
    if (!fenced) return refusedForVisitor(VISITOR_DEVICE_REFUSED);
    const result = await deviceGateway.executeToolCall(target, fenced, timeout);
    return result.error?.includes('Unknown tool API')
      ? refusedForVisitor(VISITOR_FENCE_OUTDATED)
      : result;
  } finally {
    if (
      managedWorkspaceDevice &&
      target.workspaceId &&
      managedDeviceProvider.recordMemberActivity
    ) {
      void managedDeviceProvider
        .recordMemberActivity({
          activityType: 'tool_call',
          deviceId: target.deviceId,
          durationMs: Math.max(0, Date.now() - startedAt),
          userId: target.userId,
          workspaceId: target.workspaceId,
        })
        .catch(() => {});
    }
  }
};
