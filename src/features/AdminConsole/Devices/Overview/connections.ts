import type { AdminDeviceDetail, AdminDeviceOnlineState } from '@lobechat/types';

import type { ChannelKind } from './channelKind';
import { getChannelKind, getChannelVersion } from './channelKind';

/**
 * Which sentence the empty state uses. A gateway we could not reach is
 * "checking", not "offline" — the console has no evidence of either.
 */
export type ConnectionIdleKind = 'checking' | 'offline';

/** One connection row: everything the card renders except the translated text. */
export interface ConnectionView {
  /** Raw gateway label; `null` on legacy gateways that omit it. */
  channel: string | null;
  connectedAt: Date;
  /** Stable React key — a device can reconnect on the same millisecond. */
  key: string;
  /** Which client holds the connection, when the label names a known one. */
  kind: ChannelKind | undefined;
  live: boolean;
  version: string | undefined;
}

type ConnectionSource = Pick<
  AdminDeviceDetail,
  'appVersion' | 'channels' | 'cliVersion' | 'online'
>;

/**
 * The device's live connections, ready to render.
 *
 * The server already collapses an offline or unreachable device to `channels:
 * []` (see `decorateDetail`), so a non-empty list means the connection is live
 * at read time; `live` still follows `online` so a card never claims a state
 * the presence badge contradicts.
 */
export const toConnectionViews = (device: ConnectionSource): ConnectionView[] => {
  const versions = {
    appVersion: device.appVersion ?? undefined,
    cliVersion: device.cliVersion ?? undefined,
  };
  const live = device.online === 'online';

  return (device.channels ?? []).map((channel, index) => {
    const connectedAt = new Date(channel.connectedAt);
    const kind = getChannelKind(channel.channel);

    return {
      channel: channel.channel,
      connectedAt,
      kind,
      // A channel list can hold two connections with the same `connectedAt`,
      // so the index has to be part of the key.
      key: `${connectedAt.getTime()}-${index}`,
      live,
      version: getChannelVersion(kind, versions),
    };
  });
};

/** Whether the empty state should say "checking" or "offline". */
export const getIdleConnectionKind = (online: AdminDeviceOnlineState): ConnectionIdleKind =>
  online === 'unknown' ? 'checking' : 'offline';
