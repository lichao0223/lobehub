'use client';

import type { DeviceListItem, DeviceScope } from '@lobechat/types';
import { cssVar, Flexbox, Icon, Tooltip } from '@lobehub/ui';
import { GaugeIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { ICON_SIZE } from '@/const/iconSize';

import { formatPercent } from './DeviceHealth/format';
import { USAGE_COLOR, useDeviceMetricSeries } from './DeviceHealth/shared';
import { litSegments } from './DeviceHealth/UsageMeter';
import { currentUsage } from './DeviceHealth/viewState';
import { type LoadHint, loadHint } from './deviceLoadHint';
import { formatLoadReadings } from './DeviceLoadMeter';
import { formatManagedDeviceSpec } from './managedDeviceSpec';

/**
 * The device card's load readout: the upstream segmented load bar (GaugeIcon +
 * ten fixed segments, colored by the busiest of CPU / memory / load) plus the
 * compact managed-spec label. Every device card and row renders these through
 * this component — the personal card, the console list row and the console
 * detail head — so there is exactly one load-bar implementation and one spec
 * formatter caller.
 */
export interface DeviceLoadBarProps {
  /** The device whose metrics feed the bar; scope picks a shared deviceId's row. */
  device: {
    // Only `length` is read, so a console detail row (Date) and a list row
    // (ISO string) both satisfy it without a conversion at the call site.
    channels?: { connectedAt: Date | string }[];
    deviceId: string;
    scope: DeviceScope;
  };
  /** Managed-spec summary shown beside the bar; omitted to render the bar alone. */
  deviceWithSpec?: DeviceListItem;
  /** Stop polling (an off-screen card, an offline device). */
  enabled?: boolean;
}

export const LOAD_BAR_SEGMENTS = 10;

export const DeviceLoadBar = memo<DeviceLoadBarProps>(({ device, deviceWithSpec, enabled }) => {
  const { t } = useTranslation('setting');
  const channels = device.channels ?? [];
  const online = channels.length > 0;
  const poll = enabled ?? online;
  const { data } = useDeviceMetricSeries(device.deviceId, device.scope, poll);

  const newest = data?.points.at(-1);
  const fresh = poll && newest ? currentUsage(data) : null;
  const hint = loadHint(fresh);
  if (!hint) return null;

  const tooltip = [
    formatLoadReadings(hint.readings, (key) => t(key)),
    ...(newest?.diskPercent !== null && newest?.diskPercent !== undefined
      ? [`${t('devices.health.disk')} ${formatPercent(newest.diskPercent)}`]
      : []),
  ].join(' · ');

  const specLabel = deviceWithSpec
    ? formatManagedDeviceSpec(deviceWithSpec.managedSpec, {
        formatCores: (count) => t('devices.spec.cores', { count }),
        formatGiB: (count) => t('devices.spec.gib', { count }),
      })
    : undefined;

  return (
    <>
      {specLabel && (
        <span
          style={{
            color: cssVar.colorTextSecondary,
            fontVariantNumeric: 'tabular-nums',
            fontSize: 13,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {specLabel}
        </span>
      )}
      <DeviceLoadBarVisual hint={hint} tooltip={tooltip} />
    </>
  );
});

DeviceLoadBar.displayName = 'DeviceLoadBar';

/**
 * The upstream single load bar: fixed ten segments lit up to the busiest
 * reading, GaugeIcon tinted by level, whole readout one `role='img'` labeled
 * by the tooltip. Rendered verbatim from upstream's device card so the
 * personal card and the console show the same visual.
 */
export const DeviceLoadBarVisual = memo<{
  hint: LoadHint;
  tooltip: string;
}>(({ hint, tooltip }) => {
  const peak = Math.max(...hint.readings.map((r) => r.value));
  const lit = litSegments(peak, LOAD_BAR_SEGMENTS);
  const color = USAGE_COLOR[hint.level];
  const iconColor = hint.level === 'normal' ? cssVar.colorTextTertiary : color;

  return (
    <Tooltip title={tooltip}>
      <Flexbox
        horizontal
        align={'center'}
        aria-label={tooltip}
        gap={6}
        role={'img'}
        style={{ flex: 'none' }}
      >
        <Icon icon={GaugeIcon} size={ICON_SIZE.xs} style={{ color: iconColor }} />
        <span style={{ display: 'inline-flex', flex: 'none', flexDirection: 'row', gap: 2 }}>
          {Array.from({ length: LOAD_BAR_SEGMENTS }, (_, i) => (
            <span
              key={i}
              style={{
                background: i < lit ? color : cssVar.colorFillSecondary,
                borderRadius: 1.5,
                display: 'inline-block',
                height: 10,
                width: 3,
              }}
            />
          ))}
        </span>
      </Flexbox>
    </Tooltip>
  );
});

DeviceLoadBarVisual.displayName = 'DeviceLoadBarVisual';
