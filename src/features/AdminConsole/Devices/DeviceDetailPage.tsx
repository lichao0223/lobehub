'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import type { AdminDeviceDetail, AdminDeviceTarget } from '@lobechat/types';
import {
  Button,
  Center,
  CopyButton,
  Empty,
  Flexbox,
  Icon,
  Select,
  Spin,
  Tabs,
  Tag,
  Text,
} from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { ArrowLeftIcon, BotIcon, FolderIcon, InfoIcon, SquareTerminalIcon } from 'lucide-react';
import { memo, type PropsWithChildren, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { AgentRuntimesView } from '@/features/DeviceManager/AgentRuntimes';
import { DeviceLoadBar } from '@/features/DeviceManager/DeviceLoadBar';
import { DeviceTerminalPanel } from '@/features/DeviceManager/DeviceTerminal';
import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { useDensityTokens } from '@/styles/density';

import {
  useAdminDevice,
  useAdminDeviceAgents,
  useAdminProjectDirectory,
} from '../hooks/useAdminDevices';
import { createAdminDeviceTerminalTransport } from './adminDeviceTerminalTransport';
import OverviewTab from './Overview';
import { platformIcon } from './platform';
import PresenceBadge from './PresenceBadge';
import { getAdminTerminalAvailability, hasAdminDeviceTerminal } from './terminalAvailability';

const styles = stylex.create({
  entry: {
    alignItems: 'center',
    borderRadius: cssVar.borderRadius,
    cursor: 'pointer',
    display: 'flex',
    gap: 8,
    paddingBlock: 8,
    paddingInline: 12,
  },
  /** Platform glyph in a tinted tile — the same 56px head the owner sees in settings. */
  iconTile: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillTertiary,
    borderRadius: 14,
    color: cssVar.colorTextSecondary,
    display: 'flex',
    flex: 'none',
    height: 56,
    justifyContent: 'center',
    width: 56,
  },
  /** The copyable device id under the title, in the owner page's code font. */
  id: {
    color: cssVar.colorTextSecondary,
    fontFamily: cssVar.fontFamilyCode,
    fontSize: cssVar.fontSizeSM,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});

/**
 * The frame every console page shares (nav header with the page title, then the
 * 1024px settings column). The detail page had its own 24/32 paddings before,
 * so it drifted from the list page and from the owner's device page it mirrors.
 */
const PageShell = memo<PropsWithChildren>(({ children }) => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();

  return (
    <>
      <NavHeader>
        <Text weight={500}>{t('devices.detail.title')}</Text>
      </NavHeader>
      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        {children}
      </SettingContainer>
    </>
  );
});

PageShell.displayName = 'AdminDeviceDetailPageShell';

const FilesTab = memo<{ device: AdminDeviceDetail; target: AdminDeviceTarget }>(
  ({ device, target }) => {
    const { t } = useTranslation(['adminConsole', 'common']);
    const roots = useMemo(
      () => (device.workingDirs ?? []).map((dir) => ({ label: dir.path, value: dir.path })),
      [device.workingDirs],
    );
    const [root, setRoot] = useState(device.defaultCwd ?? roots[0]?.value ?? '');
    const [relativePath, setRelativePath] = useState('');

    const { data, isLoading } = useAdminProjectDirectory(
      root ? { ...target, relativePath, root } : null,
    );

    return (
      <Flexbox gap={12}>
        <Flexbox horizontal align={'center'} gap={12}>
          <Text type={'secondary'}>{t('devices.detail.root')}</Text>
          {roots.length > 1 ? (
            <Select
              options={roots}
              style={{ minWidth: 320 }}
              value={root}
              onChange={(value) => {
                setRoot(value as string);
                setRelativePath('');
              }}
            />
          ) : (
            <Text code>{root || '—'}</Text>
          )}
          <Tag>{t('devices.detail.readonly')}</Tag>
        </Flexbox>

        <Text type={'secondary'}>{`${root}/${relativePath}`}</Text>

        {isLoading ? (
          <Center style={{ padding: 24 }}>
            <Spin />
          </Center>
        ) : !data?.entries?.length ? (
          <Empty description={t('devices.detail.emptyFiles')} />
        ) : (
          <Flexbox>
            {relativePath && (
              <div
                {...stylex.props(styles.entry)}
                onClick={() => setRelativePath(relativePath.split('/').slice(0, -1).join('/'))}
              >
                <Icon icon={FolderIcon} />
                <Text>..</Text>
              </div>
            )}
            {data.entries.map((entry) => (
              <div
                {...stylex.props(styles.entry)}
                key={entry.path}
                onClick={() => {
                  if (entry.isDirectory) setRelativePath(entry.relativePath);
                }}
              >
                <Icon icon={entry.isDirectory ? FolderIcon : InfoIcon} size={ICON_SIZE.md} />
                <Text>{entry.name}</Text>
              </div>
            ))}
          </Flexbox>
        )}
      </Flexbox>
    );
  },
);

FilesTab.displayName = 'AdminDeviceFilesTab';

/**
 * The console renders the owner page's runtime list (same rows, states and
 * rescan); only the RPC differs, because the read runs as the device's owner.
 */
const AgentsTab = memo<{ device: AdminDeviceDetail; target: AdminDeviceTarget }>(
  ({ device, target }) => {
    const { data, error, isLoading, isValidating, mutate } = useAdminDeviceAgents(target);

    return (
      <AgentRuntimesView
        showMissing
        agents={data?.agents}
        error={error?.message ?? data?.error}
        isValidating={isValidating}
        // `unknown` still tries the scan and reports the gateway's own error;
        // only a confirmed offline device skips the call.
        isLoading={isLoading}
        online={device.online !== 'offline'}
        onRescan={() => mutate()}
      />
    );
  },
);

AgentsTab.displayName = 'AdminDeviceAgentsTab';

const DeviceDetailPage = memo(() => {
  const { t } = useTranslation(['adminConsole', 'common']);
  const navigate = useNavigate();
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const deviceId = params.deviceId ?? null;
  const ownerId = searchParams.get('ownerId');
  const workspaceId = searchParams.get('workspaceId');
  const tabParam = searchParams.get('tab');
  const tab =
    tabParam === 'files' || tabParam === 'agents' || tabParam === 'terminal'
      ? tabParam
      : 'overview';

  const { data: device, isLoading } = useAdminDevice(
    deviceId,
    workspaceId,
    ownerId,
    tab === 'terminal' ? 10_000 : 0,
  );

  const target = useMemo<AdminDeviceTarget | null>(
    () => (deviceId ? { deviceId, ownerId, workspaceId } : null),
    [deviceId, ownerId, workspaceId],
  );
  const terminalTransport = useMemo(
    () => (target ? createAdminDeviceTerminalTransport(target) : undefined),
    [target],
  );

  const setTab = (next: string) => {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        if (next === 'overview') nextParams.delete('tab');
        else nextParams.set('tab', next);
        return nextParams;
      },
      { replace: true },
    );
  };

  if (isLoading) {
    return (
      <Center height={'100%'} width={'100%'}>
        <Spin />
      </Center>
    );
  }

  if (!device || !target) {
    return (
      <PageShell>
        <Flexbox gap={12}>
          <Flexbox horizontal>
            <Button
              icon={<Icon icon={ArrowLeftIcon} />}
              size={'small'}
              variant={'ghost'}
              onClick={() => navigate('/admin/devices')}
            >
              {t('devices.detail.back')}
            </Button>
          </Flexbox>
          <Empty description={t('devices.detail.loadFailedDesc')} />
          <Text type={'secondary'}>{t('devices.detail.loadFailed')}</Text>
        </Flexbox>
      </PageShell>
    );
  }

  const displayName = device.friendlyName || device.hostname || device.deviceId;
  const terminalEnabled = hasAdminDeviceTerminal(device);
  const terminalAvailability = getAdminTerminalAvailability(device);
  const activeTab = tab === 'terminal' && !terminalEnabled ? 'overview' : tab;

  return (
    <PageShell>
      <Flexbox gap={24}>
        <Flexbox horizontal>
          <Button
            icon={<Icon icon={ArrowLeftIcon} />}
            size={'small'}
            variant={'ghost'}
            onClick={() => navigate('/admin/devices')}
          >
            {t('devices.detail.back')}
          </Button>
        </Flexbox>

        {/* Same head as the owner's page: platform tile, title, then the
            copyable id and the badges on their own line. */}
        <Flexbox horizontal align={'center'} gap={16}>
          <span {...stylex.props(styles.iconTile)}>{platformIcon(device.platform, 26)}</span>
          <Flexbox flex={1} gap={4} style={{ minWidth: 0 }}>
            <Text ellipsis as={'h2'} fontSize={22} style={{ margin: 0 }} weight={600}>
              {displayName}
            </Text>
            <Flexbox horizontal align={'center'} gap={6} wrap={'wrap'}>
              <Flexbox horizontal align={'center'} gap={2} style={{ minWidth: 0 }}>
                <span {...stylex.props(styles.id)} title={device.deviceId}>
                  {device.deviceId}
                </span>
                <CopyButton content={device.deviceId} size={'small'} />
              </Flexbox>
              <PresenceBadge state={device.online ?? 'unknown'} />
              <Tag size={'small'}>{t(`devices.scope.${device.scope}`)}</Tag>
              {device.owner?.username && <Tag size={'small'}>{device.owner.username}</Tag>}
              {/* The owner card's load readout, beside the badges — the same
                  bar (and spec label) the owner sees on /settings/devices. */}
              <DeviceLoadBar
                device={{
                  channels: device.channels.map((c) => ({ connectedAt: c.connectedAt })),
                  deviceId: device.deviceId,
                  scope: device.scope,
                }}
              />
            </Flexbox>
          </Flexbox>
        </Flexbox>

        <Tabs
          activeKey={activeTab}
          items={[
            {
              icon: <Icon icon={InfoIcon} />,
              key: 'overview',
              label: t('devices.detail.tabs.overview'),
            },
            {
              icon: <Icon icon={FolderIcon} />,
              key: 'files',
              label: t('devices.detail.tabs.files'),
            },
            {
              icon: <Icon icon={BotIcon} />,
              key: 'agents',
              label: t('devices.detail.tabs.agents'),
            },
            ...(terminalEnabled
              ? [
                  {
                    icon: <Icon icon={SquareTerminalIcon} />,
                    key: 'terminal',
                    label: t('devices.detail.tabs.terminal'),
                  },
                ]
              : []),
          ]}
          onChange={setTab}
        />

        <Flexbox gap={20}>
          {activeTab === 'overview' && <OverviewTab device={device} target={target} />}
          {activeTab === 'files' && <FilesTab device={device} target={target} />}
          {activeTab === 'agents' && <AgentsTab device={device} target={target} />}
          {activeTab === 'terminal' && terminalEnabled && terminalTransport && (
            <DeviceTerminalPanel
              availability={terminalAvailability}
              deviceId={target.deviceId}
              key={`${target.workspaceId ?? ''}:${target.ownerId ?? ''}:${target.deviceId}`}
              transport={terminalTransport}
            />
          )}
        </Flexbox>
      </Flexbox>
    </PageShell>
  );
});

DeviceDetailPage.displayName = 'AdminDeviceDetailPage';

export default DeviceDetailPage;
