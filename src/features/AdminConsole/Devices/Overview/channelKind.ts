export type ChannelKind = 'cli' | 'desktop';

/**
 * Which client holds a gateway connection.
 *
 * Channels carry a suffix for variants of the same client (`desktop-dev`), so
 * the match is on the prefix. The logic mirrors
 * `@/features/DeviceManager/channelKind`, kept here as a copy because the admin
 * console must not depend on that feature (CUST-010).
 */
export const getChannelKind = (channel: string | null | undefined): ChannelKind | undefined => {
  if (!channel) return undefined;
  for (const kind of ['desktop', 'cli'] as const) {
    if (channel === kind || channel.startsWith(`${kind}-`)) return kind;
  }
  return undefined;
};

/** The version each client reports about itself on connect. */
export interface ChannelVersions {
  appVersion?: string;
  cliVersion?: string;
}

/**
 * The version a connection's client runs, or `undefined` when the device never
 * reported one (CLI-only rows carry no `appVersion`, and vice versa).
 */
export const getChannelVersion = (
  kind: ChannelKind | undefined,
  versions: ChannelVersions,
): string | undefined => {
  if (!kind) return undefined;
  return (kind === 'desktop' ? versions.appVersion : versions.cliVersion) || undefined;
};
