import { type DeviceAttachment } from '@lobechat/builtin-tool-remote-device';
import { type LobeChatDatabase } from '@lobechat/database';
import { isManagedCloudDevice, sortDevicesByActivity } from '@lobechat/types';
import debug from 'debug';

import { DeviceModel } from '@/database/models/device';
import { UserModel } from '@/database/models/user';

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

  // Workspace rows another member enrolled carry that member's name, so the
  // model can tell "my computer" from a colleague's public machine. One lookup
  // for all of them; a failed lookup only drops the names, never ownership.
  const otherOwnerIds = [...new Set(rows.map((row) => row.userId))].filter(
    (id): id is string => !!id && id !== userId,
  );
  const ownerNames = new Map<string, string | null>();
  if (otherOwnerIds.length > 0) {
    try {
      const owners = await UserModel.getDisplayInfoByIds(serverDB, otherOwnerIds);
      for (const owner of owners) {
        ownerNames.set(owner.id, owner.fullName || owner.username || null);
      }
    } catch (error) {
      log('device owner lookup failed: %O', error);
    }
  }

  const registeredDeviceIds = new Set(rows.map((device) => device.deviceId));
  const authorizedOnline = filterAuthorizedDevicePresence(registeredDeviceIds, online, scope);
  const liveById = new Map(authorizedOnline.map((d) => [d.deviceId, d]));
  await recordDevicesSeen(deviceModel, rows, new Set(liveById.keys()));
  const seen = new Set<string>();
  const fromDb = rows.map((row): DeviceAttachment => {
    seen.add(row.deviceId);
    const live = liveById.get(row.deviceId);
    const ownedByCaller = row.userId === userId;
    return {
      channels: live?.channels,
      deviceId: row.deviceId,
      friendlyName: row.friendlyName ?? null,
      hostname: live?.hostname ?? row.hostname ?? '',
      lastSeen: live?.lastSeen ?? row.lastSeenAt.toISOString(),
      ...(isManagedCloudDevice(row) && { managed: true }),
      online: !!live,
      ownedByCaller,
      ...(!ownedByCaller && { ownerName: ownerNames.get(row.userId) ?? null }),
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
    .map((d): DeviceAttachment => ({ ...d, friendlyName: null, ownedByCaller: true, scope }));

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

  // Same ownership signal as the workspace pool: this pool also carries other
  // members' public devices, so the model must be able to tell "my computer"
  // from a colleague's. A failed lookup only drops the names, never ownership.
  const otherOwnerIds = [...new Set(rows.map((row) => row.userId))].filter(
    (id): id is string => !!id && id !== userId,
  );
  const ownerNames = new Map<string, string | null>();
  if (otherOwnerIds.length > 0) {
    try {
      const owners = await UserModel.getDisplayInfoByIds(serverDB, otherOwnerIds);
      for (const owner of owners) {
        ownerNames.set(owner.id, owner.fullName || owner.username || null);
      }
    } catch (error) {
      log('device owner lookup failed: %O', error);
    }
  }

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
    const ownedByCaller = row.userId === userId;
    return {
      channels: live?.channels,
      deviceId: row.deviceId,
      friendlyName: row.friendlyName ?? null,
      hostname: live?.hostname ?? row.hostname ?? '',
      lastSeen: live?.lastSeen ?? row.lastSeenAt.toISOString(),
      ...(isManagedCloudDevice(row) && { managed: true }),
      online: !!live,
      ownedByCaller,
      ...(!ownedByCaller && { ownerName: ownerNames.get(row.userId) ?? null }),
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
    .map(
      (device): DeviceAttachment => ({
        ...device,
        friendlyName: null,
        ownedByCaller: true,
        scope: 'personal',
      }),
    );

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

/**
 * Devices the MODEL may pick in one run: the run's scoped pool plus, for a
 * workspace run, the caller's own personal devices.
 *
 * `getScopedOnlineDevices` keeps the two pools apart, and routing must keep
 * using it as is. Picking is different: a member's own machine is theirs in
 * every workspace they belong to, so asking them to share it into each
 * workspace before their own conversation can use it is pure friction. Only
 * the CALLER's personal devices are added; other members' personal devices
 * and private workspace enrollments stay invisible.
 *
 * A personal device already shared into this workspace is listed once, as its
 * workspace enrollment, so the model does not see the same machine twice.
 * Personal entries keep `scope: 'personal'`; activating one makes the
 * follow-up device calls address the personal pool (`resolveRunWorkspaceId`).
 *
 * Use when:
 * - The remote-device tool lists or activates devices for a run
 * - The device tool's system prompt lists the devices the model can pick
 *
 * Do not use for routing, authorization or share-visitor runs: they need the
 * strict pool from `getScopedOnlineDevices`.
 */
export const getRunSelectableDevices = async (
  serverDB: LobeChatDatabase,
  userId: string,
  workspaceId?: string,
  /** The run's strict pool, when the caller already read it. */
  scopedDevices?: DeviceAttachment[],
): Promise<DeviceAttachment[]> => {
  const scoped = scopedDevices ?? (await getScopedOnlineDevices(serverDB, userId, workspaceId));
  if (!workspaceId) return scoped;

  const [personal, workspaceRows] = await Promise.all([
    getScopedOnlineDevices(serverDB, userId).catch((error) => {
      log('personal device lookup for workspace run failed: %O', error);
      return [] as DeviceAttachment[];
    }),
    new DeviceModel(serverDB, userId, workspaceId).queryWorkspaceDevices().catch((error) => {
      log('workspace share lookup failed: %O', error);
      return [] as Awaited<ReturnType<DeviceModel['queryWorkspaceDevices']>>;
    }),
  ]);

  const listed = new Set(scoped.map((d) => d.deviceId));
  for (const row of workspaceRows) {
    if (row.sharedFromDeviceId) listed.add(row.sharedFromDeviceId);
  }
  // ponytail: fork 的 personal 池含跨工作区可见设备，这里只取真正的个人池设备，
  // 否则工作区运行会列出别的空间里的设备，违背 workspace run 的单空间作用域。
  const ownPersonal = personal.filter((d) => d.scope === 'personal' && !listed.has(d.deviceId));
  if (ownPersonal.length === 0) return scoped;

  return sortDevicesByActivity([...scoped, ...ownPersonal]);
};
