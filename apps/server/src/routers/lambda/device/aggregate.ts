import type {
  AggregateDeviceListItem,
  AggregateDeviceWorkspace,
  DeviceChannel,
  DeviceScope,
  ManagedDevicePhase,
} from '@lobechat/types';
import { isManagedCloudDevice, sortDevicesByActivity } from '@lobechat/types';

import { DeviceModel } from '@/database/models/device';
import { UserModel } from '@/database/models/user';
import { router } from '@/libs/trpc/lambda';
import { type DeviceAttachment, deviceGateway } from '@/server/services/deviceGateway';
import { recordDevicesSeen } from '@/server/services/deviceGateway/lastSeen';
import { filterAuthorizedDevicePresence } from '@/server/services/deviceGateway/scopedDevicePresence';

import { deviceProcedure } from './procedures';
import { loadManagedPhases } from './registry';

/** A live gateway connection as the UI-facing channel list. */
const toChannels = (conn: DeviceAttachment): DeviceChannel[] =>
  conn.channels && conn.channels.length > 0
    ? conn.channels.map((c) => ({
        channel: c.channel ?? null,
        connectedAt: c.connectedAt,
        hostname: conn.hostname ?? null,
        platform: conn.platform ?? null,
      }))
    : [
        {
          channel: null,
          connectedAt: conn.lastSeen,
          hostname: conn.hostname ?? null,
          platform: conn.platform ?? null,
        },
      ];

/**
 * Personal-scope device list across EVERY workspace the caller belongs to.
 *
 * The settings page must not require entering a workspace to see the machines
 * it can use there, so this list unions the caller's personal devices with the
 * devices of all active memberships (public + their own private enrollment, the
 * same visibility rule as `device.listDevices` in workspace scope).
 *
 * One registry query (`queryVisibleDevicesAcrossWorkspaces`) returns every row
 * with its workspace name — never a query per workspace. Gateway presence is
 * read once per principal because the gateway itself answers per principal;
 * there is no batched alternative.
 *
 * Rows are deduped by `deviceId`: the personal row wins, and the workspaces the
 * machine is visible in travel as `sharedWorkspaces`. `device.listDevices` keeps
 * its workspace/personal scope semantics — this is an additional entry point.
 */
export const aggregateRouter = router({
  listAllDevices: deviceProcedure.query(async ({ ctx }): Promise<AggregateDeviceListItem[]> => {
    const rows = await ctx.deviceModel.queryVisibleDevicesAcrossWorkspaces();

    const workspaceIds = [
      ...new Set(rows.flatMap((row) => (row.workspaceId ? [row.workspaceId] : []))),
    ];
    const scopes: (string | undefined)[] = [undefined, ...workspaceIds];

    const pools = new Map<string | undefined, DeviceAttachment[]>();
    const phases = new Map<string | undefined, Record<string, ManagedDevicePhase>>();
    await Promise.all(
      scopes.map(async (workspaceId) => {
        const [online, phaseMap] = await Promise.all([
          // One unreachable pool must not hide every other device: its devices
          // read as offline, which a retry of the list refreshes.
          deviceGateway
            .queryDeviceList(ctx.userId, workspaceId)
            .catch(() => [] as DeviceAttachment[]),
          loadManagedPhases(
            rows.filter((row) => (row.workspaceId ?? undefined) === workspaceId),
            { userId: ctx.userId, workspaceId },
          ),
        ]);
        pools.set(workspaceId, online);
        phases.set(workspaceId, phaseMap);
      }),
    );

    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const group = grouped.get(row.deviceId) ?? [];
      group.push(row);
      grouped.set(row.deviceId, group);
    }

    const primaryOf = (group: typeof rows) => {
      // A personal row is the machine's primary identity; workspace-only rows
      // pick the caller's own enrollment, then the most recently active one.
      const personal = group.find((row) => !row.workspaceId);
      if (personal) return personal;
      return [...group].sort(
        (a, b) =>
          Number(b.userId === ctx.userId) - Number(a.userId === ctx.userId) ||
          b.lastSeenAt.getTime() - a.lastSeenAt.getTime() ||
          (a.workspaceId ?? '').localeCompare(b.workspaceId ?? ''),
      )[0];
    };

    const sourcesOf = (group: typeof rows): AggregateDeviceWorkspace[] => {
      const byId = new Map<string, AggregateDeviceWorkspace>();
      for (const row of group) {
        if (!row.workspaceId || byId.has(row.workspaceId)) continue;
        byId.set(row.workspaceId, { id: row.workspaceId, name: row.workspaceName ?? null });
      }
      return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
    };

    const primaries = [...grouped.values()].map(primaryOf);
    const enrollerRows = await UserModel.findByIds(ctx.serverDB, [
      ...new Set(primaries.map((row) => row.userId)),
    ]);
    const enrollerById = new Map(
      enrollerRows.map((user) => [
        user.id,
        {
          avatar: user.avatar ?? null,
          fullName: user.fullName ?? null,
          userId: user.id,
          username: user.username ?? null,
        },
      ]),
    );

    const items = primaries.map((row): AggregateDeviceListItem => {
      const scope: DeviceScope = row.workspaceId ? 'workspace' : 'personal';
      const online = pools.get(row.workspaceId ?? undefined) ?? [];
      // A workspace's gateway pool does not know visibility, so presence is
      // filtered through the registry row — the authorization boundary.
      const live = filterAuthorizedDevicePresence(new Set([row.deviceId]), online, scope).find(
        (conn) => conn.deviceId === row.deviceId,
      );
      const channels = live ? toChannels(live) : [];

      return {
        architecture: row.architecture,
        channels,
        // A shared twin's own row has no directories; fall back to the source
        // personal row so a member sees the directories the machine actually
        // has (the same pair the admin console shows the owner).
        defaultCwd: row.defaultCwd ?? row.sharedDefaultCwd,
        deviceId: row.deviceId,
        enroller: enrollerById.get(row.userId) ?? {
          avatar: null,
          fullName: null,
          userId: row.userId,
          username: null,
        },
        friendlyName: row.friendlyName,
        hostname: row.hostname ?? live?.hostname ?? null,
        identitySource: row.identitySource,
        lastSeen: row.lastSeenAt.toISOString(),
        managedPhase: isManagedCloudDevice(row)
          ? phases.get(row.workspaceId ?? undefined)?.[row.deviceId]
          : undefined,
        metadata: row.metadata,
        online: channels.length > 0,
        platform: row.platform ?? live?.platform ?? null,
        registered: true,
        scope,
        ...(row.workspaceId
          ? { workspaceId: row.workspaceId, workspaceName: row.workspaceName ?? undefined }
          : {}),
        ...(row.workspaceId && row.sharedFromDeviceId
          ? { sharedFromDeviceId: row.sharedFromDeviceId }
          : {}),
        sharedByAdmin: scope === 'workspace' ? row.shareOrigin === 'admin' : undefined,
        sharedFromPersonal: scope === 'workspace' ? !!row.sharedFromDeviceId : undefined,
        sharedWorkspaces: sourcesOf(grouped.get(row.deviceId) ?? [row]),
        visibility: scope === 'workspace' ? row.visibility : null,
        workingDirs: (row.workingDirs?.length
          ? row.workingDirs
          : (row.sharedWorkingDirs ?? [])
        ).map(({ workspace: _workspace, ...rest }) => rest),
      };
    });

    // Personal clients register immediately before opening their socket, so —
    // exactly like `listDevices` — keep a briefly gateway-only personal device
    // visible. Workspace connections never qualify: their row is the
    // enrollment and authorization boundary.
    const seen = new Set(primaries.map((row) => row.deviceId));
    const ghosts = (pools.get(undefined) ?? [])
      .filter((conn) => !seen.has(conn.deviceId))
      .map((conn): AggregateDeviceListItem => {
        const channels = toChannels(conn);
        return {
          channels,
          defaultCwd: null,
          deviceId: conn.deviceId,
          enroller: null,
          friendlyName: null,
          hostname: conn.hostname ?? null,
          identitySource: null,
          lastSeen: channels[0]?.connectedAt ?? new Date().toISOString(),
          online: true,
          platform: conn.platform ?? null,
          registered: false,
          scope: 'personal',
          sharedWorkspaces: [],
          visibility: null,
          workingDirs: [],
        };
      });

    // Keep each pool's `lastSeenAt` current for the rows it reports online.
    await Promise.all(
      scopes.map(async (workspaceId) => {
        const scopeRows = rows.filter((row) => (row.workspaceId ?? undefined) === workspaceId);
        await recordDevicesSeen(
          workspaceId ? new DeviceModel(ctx.serverDB, ctx.userId, workspaceId) : ctx.deviceModel,
          scopeRows,
          new Set((pools.get(workspaceId) ?? []).map((conn) => conn.deviceId)),
        );
      }),
    );

    return sortDevicesByActivity([...items, ...ghosts]);
  }),
});
