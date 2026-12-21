import type { LobeChatDatabase } from '@lobechat/database';
import type { DeviceClient } from '@lobechat/types';
import debug from 'debug';

import { redisService } from '@/server/services/redis';

import { resolveDevicePrincipalWorkspaceId } from './devicePrincipal';
import { type DeviceAttachment, deviceGateway } from './index';

const log = debug('lobe-server:device-channels');

export const isDesktopChannel = (channel?: string | null) =>
  channel === 'desktop' || channel === 'desktop-dev';

/**
 * What kind of client is live on a device:
 * - `desktop` — only the LobeHub desktop app is connected (browser panel, MCP tunnel, …)
 * - `mixed` — the desktop app and `lh connect` are both connected. The gateway
 *   prefers the CLI channel and tool calls carry no channel hint, so a
 *   desktop-only call may still land on the CLI
 * - `cli-only` — only `lh connect` is connected; it handles local-system
 *   file/shell calls, plus whatever its system info opts into (browser,
 *   MCP tunnel)
 * - `unknown` — the device's clients could not be OBSERVED: the gateway did not
 *   answer, the enrollment could not be read, the device has no connection at
 *   all, or a gateway that predates channel labels reports none. Callers keep
 *   their previous behaviour
 */
export type DeviceClientKind = 'cli-only' | 'desktop' | 'mixed' | 'unknown';

/**
 * Which principal pool a SINGLE device is addressed through.
 *
 * `resolved` says whether that pool could be NAMED. A caller that already knows
 * the device lives in a workspace passes its id; a personal-context caller gets
 * it from the device's enrollment ({@link resolveDevicePrincipalWorkspaceId}).
 * When it is not resolved, only the personal pool could be asked, and its
 * emptiness is no evidence about the device: a machine shared into a workspace
 * holds no personal connection at all (its `deviceId` is derived per
 * principal), so "not in the personal pool" cannot be read as "not connected".
 */
export interface DevicePool {
  resolved: boolean;
  workspaceId?: string;
}

const poolLabel = (pool: DevicePool) =>
  pool.workspaceId ? `workspace:${pool.workspaceId}` : 'personal';

/**
 * The principal pool a single device's connection lives in.
 *
 * This is ADDRESSING, not listing. `queryDeviceList(userId, workspaceId)` asks
 * one pool: with `workspaceId` omitted that is the caller's personal pool,
 * which is the right question for a personal device and a guaranteed miss for a
 * machine shared into a workspace. Resolving the device's enrollment first gets
 * the call to the pool that actually holds the socket, and keeps the listing
 * semantics of `queryDeviceList` untouched (a personal-scope listing is a UNION
 * over pools, `readPersonalScopeDevices`; a single device is not).
 *
 * A failed lookup stays `resolved: false` rather than assuming "personal":
 * that assumption IS the silent miss this exists to end.
 */
export const resolveDevicePool = async (params: {
  db?: LobeChatDatabase;
  deviceId: string;
  userId: string;
  workspaceId?: string;
}): Promise<DevicePool> => {
  if (params.workspaceId) return { resolved: true, workspaceId: params.workspaceId };
  if (!params.db) return { resolved: false };

  try {
    return {
      resolved: true,
      workspaceId: await resolveDevicePrincipalWorkspaceId({
        db: params.db,
        deviceId: params.deviceId,
        userId: params.userId,
      }),
    };
  } catch (error) {
    log('device principal lookup failed for %s: %O', params.deviceId, error);
    return { resolved: false };
  }
};

/** `options.pool` when the caller named one, else resolve it now. */
const poolFor = async (params: {
  db?: LobeChatDatabase;
  deviceId: string;
  options?: DeviceChannelOptions;
  userId: string;
  workspaceId?: string;
}): Promise<DevicePool> =>
  params.options?.pool ??
  (await resolveDevicePool({
    db: params.options?.db,
    deviceId: params.deviceId,
    userId: params.userId,
    workspaceId: params.workspaceId,
  }));

/**
 * What one device's channel read says: three DIFFERENT facts a bare
 * `channels | undefined` cannot tell apart.
 *
 * - `found` — the gateway named this device's live connections (possibly
 *   unlabelled, on a gateway that predates `channels`: still an observed
 *   device, just without a client kind).
 * - `absent` — the gateway answered, and the device has no connection in the
 *   pool its own enrollment names. A fact about the DEVICE: it is not
 *   connected anywhere this call may reach.
 * - `unreadable` — the gateway or the enrollment did not answer, or the pool
 *   could not be named. A fact about US, and no evidence about the device.
 *
 * Collapsing the last two is what turned a shared machine into `unknown`, and
 * `unknown` into a desktop dispatch that device cannot serve.
 */
export type DeviceChannelsRead =
  | { channels: DeviceAttachment['channels']; outcome: 'found'; pool: DevicePool }
  | { outcome: 'absent'; pool: DevicePool }
  | { outcome: 'unreadable'; pool: DevicePool; reason: string };

/**
 * Read one device's live channels from a pool already chosen.
 *
 * `readDeviceList`, not `queryDeviceList`: the plain list read answers `[]` for
 * a dropped connection, byte-identical to an empty pool, which is exactly the
 * conflation this file must not make. This one reports the failure.
 */
const readChannelsInPool = async (
  userId: string,
  deviceId: string,
  pool: DevicePool,
): Promise<DeviceChannelsRead> => {
  let read: Awaited<ReturnType<typeof deviceGateway.readDeviceList>>;
  try {
    read = await deviceGateway.readDeviceList(userId, pool.workspaceId);
  } catch (error) {
    return {
      outcome: 'unreadable',
      pool,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (!read.ok) return { outcome: 'unreadable', pool, reason: read.reason };

  const device = read.devices.find((candidate) => candidate.deviceId === deviceId);
  if (device) return { channels: device.channels, outcome: 'found', pool };

  // An unresolved principal only proves the PERSONAL pool lacks the device,
  // and a shared machine is never in that pool. That is not a fact about the
  // device, so it must not become `absent`.
  if (!pool.resolved) return { outcome: 'unreadable', pool, reason: 'DEVICE_PRINCIPAL_UNRESOLVED' };
  return { outcome: 'absent', pool };
};

/** The client kind a read proves, or `unknown` when it observed nothing. */
const clientKindOf = (read: DeviceChannelsRead): DeviceClientKind =>
  read.outcome === 'found' ? clientKindFromChannels(read.channels) : 'unknown';

/**
 * Read one device's live channels from the pool its enrollment names.
 *
 * Use when:
 * - A caller must know which client is on ONE device, or must read that
 *   device's system info, and cannot trust its own `workspaceId` to name that
 *   device's principal
 * - The difference between "this device has no connection" and "we could not
 *   ask" decides what to do next
 *
 * Expects:
 * - `workspaceId`, when present, is the principal the caller already resolved;
 *   passing it skips the enrollment read
 * - `db` for a personal-context call: without it a shared device's principal
 *   cannot be named, and the read reports `unreadable` instead of guessing
 *
 * Returns:
 * - {@link DeviceChannelsRead}
 */
export const readDeviceChannels = async (params: {
  db?: LobeChatDatabase;
  deviceId: string;
  userId: string;
  workspaceId?: string;
}): Promise<DeviceChannelsRead> => {
  const pool = await resolveDevicePool(params);
  return readChannelsInPool(params.userId, params.deviceId, pool);
};

/**
 * One device client's system info, read in the pool that device lives in.
 *
 * Every system-info read in this file goes through here so the pool is a VALUE
 * the caller carries, never something re-derived: a read addressed to the
 * caller's own `workspaceId` (empty for a personal run) answers nothing on a
 * shared machine, and "nothing" then reads as an old client that cannot do the
 * thing being probed.
 *
 * Use when:
 * - Probing one client's capabilities (`supportedTools`, `supportedToolCallTypes`,
 *   `supportedMcpFeatures`) on a device whose pool the caller just resolved
 *
 * Expects:
 * - `pool` from {@link resolveDevicePool}, not a re-derived `workspaceId`
 *
 * Returns:
 * - The gateway's `readDeviceSystemInfo` result, unchanged
 */
export const readDeviceClientSystemInfo = (
  userId: string,
  deviceId: string,
  pool: DevicePool,
  options: Parameters<typeof deviceGateway.readDeviceSystemInfo>[3],
): ReturnType<typeof deviceGateway.readDeviceSystemInfo> =>
  deviceGateway.readDeviceSystemInfo(userId, deviceId, pool.workspaceId, options);

/**
 * What a caller hands these reads.
 *
 * - `db` is what lets a PERSONAL-context caller NAME the device's real pool. It
 *   is optional so a caller with no database (an older dispatch path, a test)
 *   keeps compiling and gets the previous behaviour: only the personal pool can
 *   be asked, and a shared machine reads as `unknown`.
 * - `pool` is a pool the caller already resolved ({@link resolveDevicePool}).
 *   Pass it whenever a second read follows, so both reads ask the SAME
 *   principal instead of re-deriving one and possibly diverging.
 */
export interface DeviceChannelOptions {
  db?: LobeChatDatabase;
  pool?: DevicePool;
}

/**
 * Resolve which client kind is live on `deviceId`, from the gateway's presence
 * in the pool that device's enrollment names.
 *
 * Tool calls that only the desktop app can serve (browser, MCP tunnel) must
 * check this before dispatch: the gateway delivers a call to whichever
 * connection the device holds, and a CLI-only device cannot run it.
 *
 * Pass `options.db` from a personal-context caller. A machine shared into one
 * of the caller's workspaces has no personal connection, so a personal-pool
 * read of it finds nothing and would report `unknown` — which callers turn
 * into a desktop dispatch the device cannot serve.
 */
export const resolveDeviceClientKind = async (
  userId: string,
  deviceId: string,
  workspaceId?: string,
  options?: DeviceChannelOptions,
): Promise<DeviceClientKind> => {
  const pool = await poolFor({ deviceId, options, userId, workspaceId });
  const read = await readChannelsInPool(userId, deviceId, pool);
  if (read.outcome === 'found') return clientKindOf(read);

  if (read.outcome === 'absent') {
    log('device %s has no connection in its %s pool', deviceId, poolLabel(read.pool));
  } else {
    log('device %s unreadable in its %s pool: %s', deviceId, poolLabel(read.pool), read.reason);
  }
  return 'unknown';
};

export const clientKindFromChannels = (
  deviceChannels: ReadonlyArray<{ channel?: string | null }> | undefined,
): DeviceClientKind => {
  const channels = (deviceChannels ?? []).map((c) => c.channel).filter((c): c is string => !!c);
  if (channels.length === 0) return 'unknown';
  const desktopChannels = channels.filter(isDesktopChannel).length;
  if (desktopChannels === 0) return 'cli-only';
  return desktopChannels === channels.length ? 'desktop' : 'mixed';
};

/**
 * Which client on `deviceId` runs a tunneled MCP call (a stdio or
 * local-network server), or `undefined` when none of its clients can.
 *
 * The desktop app always can and wins whenever it is connected: one call per
 * device must land on one process, or a stateful stdio server's session would
 * split across the two clients. A device with only `lh connect` runs it when
 * that CLI reports `mcp` in `supportedToolCallTypes` — an older CLI
 * dispatched the call by apiName to a same-named local tool. `unknown`
 * presence keeps the desktop routing these calls always had: that fallback
 * covers a gateway we could not ask, a device whose clients are unlabelled,
 * and a device that is simply not connected — none of which says "desktop
 * app", so the dispatch is unchanged and the gateway answers for the failure.
 *
 * Only an OBSERVED device changes the answer, and both reads below use the
 * pool the device's enrollment names: channels and system info must be asked
 * of the same principal, or the second read lands in the wrong pool, answers
 * nothing, and reads as an old CLI that cannot run MCP.
 *
 * An OBSERVED CLI that cannot answer that probe is `undefined`, never
 * `['desktop']`: the desktop app is not connected, so that dispatch could only
 * be delivered to nothing.
 *
 * Pass `clientKind` when the caller already read the device's channels, and
 * `options.db` from a personal-context caller (see `readDeviceChannels`).
 */
export const resolveMcpClientKinds = async (
  userId: string,
  deviceId: string,
  workspaceId?: string,
  clientKind?: DeviceClientKind,
  options?: DeviceChannelOptions,
): Promise<DeviceClient[] | undefined> => {
  const pool = await poolFor({ deviceId, options, userId, workspaceId });
  const kind = clientKind ?? clientKindOf(await readChannelsInPool(userId, deviceId, pool));
  if (kind !== 'cli-only') return ['desktop'];

  const cli = await readDeviceClientSystemInfo(userId, deviceId, pool, { clientKinds: ['cli'] });
  if (cli.ok && cli.systemInfo.supportedToolCallTypes?.includes('mcp')) return ['cli'];
  log(
    'cli-only device %s cannot run MCP calls in its %s pool: %s',
    deviceId,
    poolLabel(pool),
    cli.ok ? 'CLI predates MCP support' : cli.reason,
  );
  return undefined;
};

/**
 * The MCP features (`supportedMcpFeatures`) of the client that runs a device's
 * tunneled MCP calls (`clientKinds`, from {@link resolveMcpClientKinds}): with
 * `'apps'` it runs a call with its MCP Apps options and serves a result's view
 * (`readMcpUiResource`). An older client reports none, so its results stay
 * plain; `undefined` when the device didn't answer, which says nothing about
 * its version. Only answers are cached, for a minute.
 *
 * `target.workspaceId` is the run's idea of the device's pool, and a
 * personal-scope run has none — so for a shared machine this read used to hit
 * an empty personal pool and cache "no features" under a key naming the wrong
 * pool. Same defect as {@link resolveMcpClientKinds}, same fix: without a
 * named pool, resolve the device's real principal first, so the read and its
 * cache entry describe the pool the device actually lives in.
 */
export const resolveMcpDeviceFeatures = async (
  userId: string,
  target: { clientKinds: DeviceClient[]; deviceId: string; workspaceId?: string },
  options?: DeviceChannelOptions,
): Promise<string[] | undefined> => {
  const { clientKinds, deviceId, workspaceId } = target;
  const pool = await poolFor({ deviceId, options, userId, workspaceId });

  return redisService.mcpDeviceRelay.rememberFeatures(
    { clientKinds, deviceId, userId, workspaceId: pool.workspaceId },
    async () => {
      const read = await readDeviceClientSystemInfo(userId, deviceId, pool, { clientKinds });
      if (!read.ok) {
        log(
          'MCP features of device %s unanswered in its %s pool: %s',
          deviceId,
          poolLabel(pool),
          read.reason,
        );
        return undefined;
      }
      return read.systemInfo.supportedMcpFeatures ?? [];
    },
  );
};
