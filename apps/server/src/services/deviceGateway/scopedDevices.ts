import { type DeviceAttachment } from '@lobechat/builtin-tool-remote-device';
import { type LobeChatDatabase } from '@lobechat/database';
import { isManagedCloudDevice, sortDevicesByActivity } from '@lobechat/types';
import debug from 'debug';

import { DeviceModel } from '@/database/models/device';

import { deviceGateway } from './index';
import { recordDevicesSeen } from './lastSeen';
import { filterAuthorizedDevicePresence } from './scopedDevicePresence';

const log = debug('lobe-server:device-scope');

/**
 * Online devices an agent run may reach, scoped to a SINGLE principal and built
 * the way the device-settings page (`device.ts` listDevices) does — the
 * DB-registered rows merged with the live gateway pool.
 *
 * Scope:
 * - workspace run (`workspaceId` set) → ONLY that workspace's devices. Personal
 *   devices are never exposed to a workspace conversation.
 * - personal run (no `workspaceId`) → the user's personal devices PLUS the
 *   workspace devices they may see (public devices, plus their own private
 *   enrollment, of every active membership), each tagged with the workspace
 *   that holds its connection. The personal settings page and a personal run
 *   must not require entering a workspace to use them.
 *
 * Each device carries:
 * - `scope` (`personal` | `workspace`): which pool it came from.
 * - `workspaceId`: the `workspace:<id>` principal holding a workspace device's
 *   connection, so a personal run addresses it through that pool.
 * - `friendlyName`: the user-set alias from the DB. The gateway only knows the
 *   raw hostname, so without this merge the device shows up as e.g.
 *   `VM-6-209-ubuntu` and the user can't recognise which machine it is.
 *
 * Rows include offline DB devices (`online: false`); callers that only want live
 * devices filter on `online`. Managed cloud devices carry `managed: true`: the
 * model-facing device tool treats them as always online (`toAvailableDevices`),
 * while `online` stays the live gateway presence that routing reads.
 *
 * The **gateway is authoritative** for liveness, while the database is
 * authoritative for workspace enrollment and visibility. Personal lookups may
 * degrade to Gateway-only transient devices during auto-registration; workspace
 * lookups fail closed when their registry query is unavailable.
 *
 * Use when:
 * - Agent planning or a server runtime needs devices eligible in one principal
 * - Device metadata must combine persistent registration with current presence
 *
 * Expects:
 * - `workspaceId`, when present, has already passed an authorized workspace scope
 *
 * Returns:
 * - Registered devices with scoped liveness, plus personal-only transient devices
 */
export const getScopedOnlineDevices = async (
  serverDB: LobeChatDatabase,
  userId: string,
  workspaceId?: string,
): Promise<DeviceAttachment[]> => {
  const deviceModel = new DeviceModel(serverDB, userId, workspaceId);
  const scope: 'personal' | 'workspace' = workspaceId ? 'workspace' : 'personal';

  if (!workspaceId) return readPersonalScopeDevices(serverDB, userId);

  const [rows, online] = await Promise.all([
    deviceModel.queryWorkspaceDevices().catch((error) => {
      log('DB device lookup failed (scope=%s); failing closed: %O', scope, error);
      return [] as Awaited<ReturnType<typeof deviceModel.queryPersonal>>;
    }),
    deviceGateway.queryDeviceList(userId, workspaceId),
  ]);

  const registeredDeviceIds = new Set(rows.map((device) => device.deviceId));
  const authorizedOnline = filterAuthorizedDevicePresence(registeredDeviceIds, online, scope);
  const liveById = new Map(authorizedOnline.map((d) => [d.deviceId, d]));
  await recordDevicesSeen(deviceModel, rows, new Set(liveById.keys()));
  const seen = new Set<string>();
  const fromDb = rows.map((row): DeviceAttachment => {
    seen.add(row.deviceId);
    const live = liveById.get(row.deviceId);
    return {
      channels: live?.channels,
      deviceId: row.deviceId,
      friendlyName: row.friendlyName ?? null,
      hostname: live?.hostname ?? row.hostname ?? '',
      lastSeen: live?.lastSeen ?? row.lastSeenAt.toISOString(),
      ...(isManagedCloudDevice(row) && { managed: true }),
      online: !!live,
      platform: live?.platform ?? row.platform ?? '',
      scope,
      workspaceId,
    };
  });
  // Personal clients register immediately before opening their socket, but a
  // short race can still expose the live connection first. Preserve that
  // compatibility only for personal scope. Workspace rows are authorization:
  // a Gateway-only connection may be a stale process that missed Unshare and
  // must never become visible or executable again.
  const transient = authorizedOnline
    .filter((d) => !seen.has(d.deviceId))
    .map((d): DeviceAttachment => ({ ...d, friendlyName: null, scope }));

  // Online first, then most recently active — the same order the settings list
  // and the run-target picker render, so "the first device" means the same
  // thing to the model as it does to the user reading the picker.
  return sortDevicesByActivity([...fromDb, ...transient]);
};

/**
 * The personal-scope pool: the caller's own machines plus every workspace
 * device they may see. The registry read is ONE query over all memberships
 * (`queryVisibleDevicesAcrossWorkspaces`); gateway presence is read once per
 * workspace because the gateway only answers per principal.
 */
const readPersonalScopeDevices = async (
  serverDB: LobeChatDatabase,
  userId: string,
): Promise<DeviceAttachment[]> => {
  const deviceModel = new DeviceModel(serverDB, userId);

  const [rows, online] = await Promise.all([
    deviceModel.queryVisibleDevicesAcrossWorkspaces().catch((error) => {
      log('DB device lookup failed (scope=personal); using gateway only: %O', error);
      return [];
    }),
    deviceGateway.queryDeviceList(userId, undefined),
  ]);

  const workspaceIds = [
    ...new Set(rows.flatMap((row) => (row.workspaceId ? [row.workspaceId] : []))),
  ];
  const onlineByWorkspace = new Map<string, DeviceAttachment[]>(
    await Promise.all(
      workspaceIds.map(async (id) => {
        // One unreachable workspace must not blank the whole personal pool.
        const pool = await deviceGateway.queryDeviceList(userId, id).catch((error) => {
          log('gateway device lookup failed (workspace=%s): %O', id, error);
          return [] as DeviceAttachment[];
        });
        return [id, pool] as const;
      }),
    ),
  );

  const seen = new Set<string>();
  const devices = rows.map((row): DeviceAttachment => {
    const isWorkspace = !!row.workspaceId;
    const pool = isWorkspace ? (onlineByWorkspace.get(row.workspaceId!) ?? []) : online;
    const live = filterAuthorizedDevicePresence(
      new Set([row.deviceId]),
      pool,
      isWorkspace ? 'workspace' : 'personal',
    ).find((conn) => conn.deviceId === row.deviceId);
    seen.add(row.deviceId);
    return {
      channels: live?.channels,
      deviceId: row.deviceId,
      friendlyName: row.friendlyName ?? null,
      hostname: live?.hostname ?? row.hostname ?? '',
      lastSeen: live?.lastSeen ?? row.lastSeenAt.toISOString(),
      ...(isManagedCloudDevice(row) && { managed: true }),
      online: !!live,
      platform: live?.platform ?? row.platform ?? '',
      scope: isWorkspace ? 'workspace' : 'personal',
      ...(row.workspaceId && { workspaceId: row.workspaceId }),
    };
  });

  // Personal clients register immediately before opening their socket; keep
  // that brief Gateway-first race. Workspace rows never qualify: the row is the
  // enrollment and authorization boundary.
  const transient = online
    .filter((device) => !seen.has(device.deviceId))
    .map((device): DeviceAttachment => ({ ...device, friendlyName: null, scope: 'personal' }));

  await Promise.all([
    recordDevicesSeen(
      deviceModel,
      rows.filter((row) => !row.workspaceId),
      new Set(devices.filter((d) => d.scope === 'personal' && d.online).map((d) => d.deviceId)),
    ),
    ...workspaceIds.map((id) =>
      recordDevicesSeen(
        new DeviceModel(serverDB, userId, id),
        rows.filter((row) => row.workspaceId === id),
        new Set(devices.filter((d) => d.workspaceId === id && d.online).map((d) => d.deviceId)),
      ),
    ),
  ]);

  return sortDevicesByActivity([...devices, ...transient]);
};
