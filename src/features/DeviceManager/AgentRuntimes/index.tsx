'use client';

import type { HeterogeneousAgentScanMap } from '@lobechat/heterogeneous-agents';
import type { DeviceListItem } from '@lobechat/types';
import { Button, createStaticStyles, cssVar, Flexbox, Tag, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { CONNECTABLE_PROVIDERS } from '@/features/ConnectAgent/providers';
import { DeviceCliUpdate } from '@/features/HeterogeneousAgent/ExecutionEnvironment/DeviceCliUpdate';
import { useClientDataSWR } from '@/libs/swr';
import { deviceService } from '@/services/device';

import FieldLabel from '../FieldLabel';
import { partitionScan } from './partitionScan';

const styles = createStaticStyles(({ css }) => ({
  row: css`
    padding-block: 8px;
    padding-inline: 10px;
    border-radius: ${cssVar.borderRadius};
    background: ${cssVar.colorFillQuaternary};
  `,
}));

export interface AgentRuntimesViewProps {
  agents?: HeterogeneousAgentScanMap;
  /**
   * The device the runtimes belong to, for the one-click CLI update action.
   * Omitted by the admin console, which stays read-only (CUST-010).
   */
  device?: DeviceListItem;
  /** Scan failure reported by the server (a live tool call), not an HTTP error. */
  error?: string;
  isLoading: boolean;
  isValidating?: boolean;
  /** False when the device has no live connection, so there is nothing to ask. */
  online: boolean;
  onRescan: () => void;
  /**
   * Console detail keeps the probed-but-absent runtimes as one muted line; the
   * owner page dropped them as noise. Installed rows are identical either way.
   */
  showMissing?: boolean;
}

/**
 * The runtime list shared by the owner's device page and the admin console's
 * device detail. Fetching differs (owner RPC vs. admin RPC), the presentation
 * must not.
 */
export const AgentRuntimesView = ({
  agents,
  device,
  error,
  isLoading,
  isValidating,
  online,
  showMissing,
  onRescan,
}: AgentRuntimesViewProps) => {
  const { t } = useTranslation('setting');

  if (!online) {
    return (
      <Text fontSize={12} type={'secondary'}>
        {t('devices.agents.offline')}
      </Text>
    );
  }

  if (isLoading) {
    return (
      <Text fontSize={12} type={'secondary'}>
        {t('devices.agents.scanning')}
      </Text>
    );
  }

  const rescan = (
    <Button loading={isValidating} size={'small'} onClick={onRescan}>
      {t('devices.agents.rescan')}
    </Button>
  );

  if (error || !agents) {
    return (
      <Flexbox gap={8}>
        <Text fontSize={12} type={'secondary'}>
          {t('devices.agents.error', { error: error ?? '' })}
        </Text>
        <Flexbox horizontal>{rescan}</Flexbox>
      </Flexbox>
    );
  }

  // Only what is installed is listed as a runtime; the not-found list read as
  // noise on the owner page and stays a single line on the console.
  const { installed, missing } = partitionScan(agents, CONNECTABLE_PROVIDERS);

  return (
    <Flexbox gap={8}>
      <FieldLabel extra={rescan}>{t('devices.agents.installed')}</FieldLabel>
      {installed.length === 0 ? (
        <Text fontSize={12} type={'secondary'}>
          {t('devices.agents.empty')}
        </Text>
      ) : (
        installed.map(({ provider, updatable, version }) => (
          <Flexbox
            horizontal
            align={'center'}
            className={styles.row}
            gap={10}
            key={provider.type}
            wrap={'wrap'}
          >
            <provider.brand.Avatar size={24} />
            <Text ellipsis style={{ flex: 1, minWidth: 0 }} weight={500}>
              {provider.title}
            </Text>
            {version && <Tag size={'small'}>{version}</Tag>}
            {device && (
              <DeviceCliUpdate
                agentType={provider.type}
                device={device}
                displayName={provider.title}
                updatable={updatable}
                version={version}
                onFinish={onRescan}
              />
            )}
          </Flexbox>
        ))
      )}
      {showMissing && missing.length > 0 && (
        <Text fontSize={12} type={'secondary'}>
          {t('devices.agents.missing', {
            names: missing.map((provider) => provider.title).join(', '),
          })}
        </Text>
      )}
    </Flexbox>
  );
};

/**
 * The agent runtimes installed on the device (Claude Code, Codex, …), probed
 * live over the device connection. Only an online device can answer, so an
 * offline one says so instead of showing a stale or empty list.
 */
const AgentRuntimes = ({ device }: { device: DeviceListItem }) => {
  const online = (device.channels ?? []).length > 0;

  const { data, error, isLoading, isValidating, mutate } = useClientDataSWR(
    online ? ['device/agentScan', device.deviceId] : null,
    () => deviceService.scanAgents({ deviceId: device.deviceId }),
    { revalidateOnFocus: false },
  );

  return (
    <AgentRuntimesView
      agents={data?.agents}
      device={device}
      error={error?.message ?? data?.error}
      isLoading={isLoading}
      isValidating={isValidating}
      online={online}
      onRescan={() => mutate()}
    />
  );
};

export default AgentRuntimes;
