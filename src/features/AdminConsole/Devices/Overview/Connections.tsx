'use client';

import type { AdminDeviceDetail } from '@lobechat/types';
import { Flexbox, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import dayjs from 'dayjs';
import { CableIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { DetailCard } from './cards';
import type { ConnectionView } from './connections';
import { getIdleConnectionKind, toConnectionViews } from './connections';

const styles = stylex.create({
  card: {
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadiusLG,
    borderStyle: 'solid',
    borderWidth: 1,
    paddingBlock: 8,
    paddingInline: 12,
  },
  // Sits on a text line next to the client name, so it is aligned as a glyph
  // rather than as a flex box.
  dot: {
    borderRadius: '50%',
    display: 'inline-block',
    height: 8,
    verticalAlign: 'middle',
    width: 8,
  },
  dotLive: {
    backgroundColor: cssVar.colorSuccess,
  },
  dotIdle: {
    backgroundColor: cssVar.colorTextQuaternary,
  },
  idleLine: {
    paddingBlock: 8,
  },
});

interface PresenceDotProps {
  /** Human-readable connection state, also read by screen readers. */
  label: string;
  live: boolean;
}

/**
 * Connection state dot. The colour is never the only carrier: the dot exposes
 * the same state through `aria-label`/`title`, and the line beside it says how
 * long the connection has held.
 */
const PresenceDot = ({ label, live }: PresenceDotProps) => (
  <span
    aria-label={label}
    role={'img'}
    title={label}
    {...stylex.props(styles.dot, live ? styles.dotLive : styles.dotIdle)}
  />
);

interface ConnectionCardProps {
  /** Client name, already translated for legacy gateways. */
  channel: string;
  /** Second line for anything beyond the connection itself, e.g. update progress. */
  detail?: ReactNode;
  /** Right-aligned action, e.g. the client's update button (T-142c). */
  extra?: ReactNode;
  live: boolean;
  /** How long the connection has held. */
  status: ReactNode;
  version?: string;
}

/**
 * One client connection: state dot, client, version and connection status on a
 * vertically centered line; anything more goes on a second line.
 */
export const ConnectionCard = ({
  channel,
  detail,
  extra,
  live,
  status,
  version,
}: ConnectionCardProps) => {
  const { t } = useTranslation('setting');
  const stateLabel = live ? t('devices.status.online') : t('devices.status.offline');

  return (
    <div {...stylex.props(styles.card)}>
      <Flexbox horizontal align={'center'} gap={8}>
        <Text style={{ flex: 'none' }}>
          <PresenceDot label={stateLabel} live={live} />
        </Text>
        <Text weight={500}>{channel}</Text>
        {version && <Tag size={'small'}>v{version}</Tag>}
        <Flexbox flex={1} style={{ minWidth: 0 }}>
          {status}
        </Flexbox>
        {extra}
      </Flexbox>
      {detail}
    </div>
  );
};

interface ConnectionsProps {
  device: AdminDeviceDetail;
  /**
   * Right-aligned per-connection slot — the console's update actions live here
   * (T-142c). Called once per connection with the row it belongs to.
   */
  renderExtra?: (view: ConnectionView) => ReactNode;
}

/**
 * The device's live connections as one card per client, each with the version
 * the client runs and how long it has been connected.
 *
 * Everything here is read from data the console already has: the server
 * collapses an offline or unreachable device to `channels: []`, so an empty
 * list is a real state to name ("offline" / "checking"), never an empty card.
 */
const Connections = memo<ConnectionsProps>(({ device, renderExtra }) => {
  const { t } = useTranslation('setting');

  const views = toConnectionViews(device);
  const idleStatus =
    getIdleConnectionKind(device.online) === 'checking'
      ? t('devices.status.checking')
      : t('devices.status.offline');

  const plainStatus = (text: string) => (
    <Text ellipsis fontSize={12} type={'secondary'}>
      {text}
    </Text>
  );

  return (
    <DetailCard icon={CableIcon} title={t('devices.detail.channels', { ns: 'adminConsole' })}>
      {views.length === 0 ? (
        // Nothing connected: say why, and how long ago the device was last
        // seen — unless presence itself is unknown, in which case we have no
        // "last seen" worth quoting.
        <Text {...stylex.props(styles.idleLine)} fontSize={12} type={'secondary'}>
          {device.online === 'unknown'
            ? idleStatus
            : `${idleStatus} · ${t('devices.lastSeen', {
                time: dayjs(device.lastSeenAt).fromNow(),
              })}`}
        </Text>
      ) : (
        <Flexbox gap={8}>
          {views.map((view) => (
            <Flexbox gap={4} key={view.key}>
              <ConnectionCard
                channel={view.channel ?? t('devices.channel.unknown')}
                extra={renderExtra?.(view)}
                live={view.live}
                version={view.version}
                status={plainStatus(
                  t('devices.channel.connected', { time: dayjs(view.connectedAt).fromNow() }),
                )}
              />
            </Flexbox>
          ))}
        </Flexbox>
      )}
    </DetailCard>
  );
});

Connections.displayName = 'AdminDeviceConnections';

export default Connections;
