'use client';

import type { AdminDeviceDetail, AdminDeviceTarget } from '@lobechat/types';
import { ActionIcon, Button, confirmModal, Flexbox, Popover, Text } from '@lobehub/ui';
import { DownloadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ownerDisplayName } from '../utils';
import type { ConnectionView } from './connections';
import { useAdminChannelUpdate } from './useAdminChannelUpdate';

const confirmCopy = (ownerName: string, mode: 'app' | 'cli', locale: 'zh-CN' | 'en-US') => {
  if (locale === 'zh-CN') {
    return mode === 'app'
      ? `该设备属于 ${ownerName}。更新期间设备会离线并重启，当前运行中的任务可能中断。此操作会被审计。`
      : `该设备属于 ${ownerName}。更新或重启期间设备会离线并重启，当前运行中的任务可能中断。此操作会被审计。`;
  }
  return mode === 'app'
    ? `This device belongs to ${ownerName}. During the update, it will go offline and restart, which may interrupt running tasks. This action is audited.`
    : `This device belongs to ${ownerName}. During the update or restart, it will go offline and restart, which may interrupt running tasks. This action is audited.`;
};

const ChannelActions = ({
  device,
  target,
  view,
  hasCliChannel,
}: {
  device: AdminDeviceDetail;
  target: AdminDeviceTarget;
  view: ConnectionView;
  hasCliChannel: boolean;
}) => {
  const { t, i18n } = useTranslation(['adminConsole', 'common', 'setting']);
  const enabled = device.online === 'online' && !device.managedPhase;
  const update = useAdminChannelUpdate(target, view.kind ?? 'desktop', enabled, hasCliChannel);
  const owner = ownerDisplayName(device.owner);
  if (!view.kind || device.managedPhase) return null;
  const disabledReason =
    device.online === 'offline'
      ? t('devices.channelUpdate.offline', { ns: 'adminConsole' })
      : device.online === 'unknown'
        ? t('devices.channelUpdate.unknown', { ns: 'adminConsole' })
        : undefined;

  const confirm = (mode: 'app' | 'cli', updateCli = false, retry = false) =>
    confirmModal({
      cancelText: t('cancel', { ns: 'common' }),
      content: confirmCopy(owner, mode, i18n.language.startsWith('zh') ? 'zh-CN' : 'en-US'),
      okText:
        mode === 'app'
          ? t('devices.channelUpdate.install', { ns: 'adminConsole' })
          : t(updateCli ? 'devices.cliUpdate.update' : 'devices.cliUpdate.restart', {
              ns: 'setting',
            }),
      onOk: () => (mode === 'app' ? update.app.install() : update.cli.restart(updateCli, retry)),
      title:
        mode === 'app'
          ? t('devices.channelUpdate.installTitle', { ns: 'adminConsole' })
          : t(updateCli ? 'devices.cliUpdate.update' : 'devices.cliUpdate.restart', {
              ns: 'setting',
            }),
    });

  if (view.kind === 'desktop') {
    const app = update.app;
    const appView = app.view;
    const error =
      appView.kind === 'idle' && appView.outcome !== 'latest' ? appView.outcome?.error : undefined;
    const hint =
      appView.kind === 'unsupported'
        ? t(`devices.appUpdate.unsupported.${appView.reason}`, { ns: 'setting' })
        : appView.kind === 'unavailable'
          ? t('devices.appUpdate.unavailable', { ns: 'setting' })
          : appView.kind === 'downloading'
            ? t('devices.appUpdate.downloading', {
                ns: 'setting',
                version: appView.targetVersion ?? '',
              })
            : appView.kind === 'ready'
              ? t('devices.appUpdate.ready', { ns: 'setting', version: appView.targetVersion })
              : appView.kind === 'restarting'
                ? t('devices.appUpdate.restartingHint', {
                    ns: 'setting',
                    version: appView.targetVersion,
                  })
                : appView.kind === 'updated'
                  ? t('devices.appUpdate.updated', { ns: 'setting', version: appView.version })
                  : appView.kind === 'installFailed'
                    ? t('devices.appUpdate.installFailed', {
                        ns: 'setting',
                        version: appView.currentVersion,
                      })
                    : appView.kind === 'timedOut'
                      ? t('devices.appUpdate.timedOut', { ns: 'setting' })
                      : appView.kind === 'idle' && appView.outcome === 'latest'
                        ? t('alreadyUpToDate', { ns: 'common' })
                        : error
                          ? t('devices.appUpdate.checkFailed', { ns: 'setting', message: error })
                          : appView.kind === 'checking'
                            ? t('devices.channelUpdate.checking', {
                                ns: 'adminConsole',
                                defaultValue: 'Checking for updates…',
                              })
                            : undefined;
    const failed = !!error || ['installFailed', 'timedOut', 'unavailable'].includes(appView.kind);
    const action = app.action;
    const actions = disabledReason ? (
      <Button disabled size={'small'} title={disabledReason} variant={'ghost'}>
        {t('devices.channelUpdate.check', { ns: 'adminConsole' })}
      </Button>
    ) : action === 'check' || action === 'retry' ? (
      <Button
        loading={app.requesting || (action === 'retry' && app.refreshing)}
        size={'small'}
        variant={'ghost'}
        onClick={() => (action === 'retry' ? app.retry() : app.check())}
      >
        {t(action === 'retry' ? 'retry' : 'checkForUpdates', { ns: 'common' })}
      </Button>
    ) : action === 'checking' || action === 'downloading' || action === 'restarting' ? (
      <Button disabled loading size={'small'} variant={'ghost'}>
        {action === 'downloading' && appView.kind === 'downloading'
          ? t('downloadingUpdate', { ns: 'common', percent: appView.progress ?? 0 })
          : action === 'restarting'
            ? t('devices.appUpdate.restarting', { ns: 'setting' })
            : t('checkForUpdates', { ns: 'common' })}
      </Button>
    ) : action === 'install' && appView.kind === 'ready' ? (
      <Button size={'small'} variant={'secondary'} onClick={() => confirm('app')}>
        {t('devices.channelUpdate.install', { ns: 'adminConsole' })}
      </Button>
    ) : null;

    return (
      <Flexbox align={'flex-end'} gap={4}>
        {actions}
        {disabledReason && (
          <Text fontSize={12} type={'secondary'}>
            {disabledReason}
          </Text>
        )}
        {hint && (
          <Text fontSize={12} type={failed ? 'danger' : 'secondary'}>
            {hint}
          </Text>
        )}
        {error && (
          <Button size={'small'} variant={'ghost'} onClick={app.check}>
            {t('devices.channelUpdate.retryCheck', { ns: 'adminConsole' })}
          </Button>
        )}
      </Flexbox>
    );
  }

  const cli = update.cli;
  const state = cli.state;
  const operation = cli.operation;
  const errorDetails = cli.error || (cli.view === 'failed' ? operation?.error : undefined);
  const status =
    cli.view === 'ready' && cli.checked && !cli.error
      ? t('alreadyUpToDate', { ns: 'common' })
      : t(`devices.cliUpdate.${cli.view}`, { ns: 'setting', defaultValue: cli.view });

  return (
    <Flexbox align={'flex-end'} gap={4}>
      <Flexbox horizontal align={'center'} gap={8}>
        {disabledReason ? (
          <Button disabled size={'small'} title={disabledReason} variant={'ghost'}>
            {t('devices.channelUpdate.check', { ns: 'adminConsole' })}
          </Button>
        ) : (
          <>
            {(cli.error || cli.view === 'failed' || cli.view === 'timedOut') && (
              <Button size={'small'} variant={'ghost'} onClick={cli.refresh}>
                {t('devices.cliUpdate.retryRead', { ns: 'setting' })}
              </Button>
            )}
            {state?.latestVersion && cli.view !== 'pending' && cli.view !== 'timedOut' && (
              <>
                <Text fontSize={12} type={'secondary'}>
                  {t('devices.cliUpdate.available', {
                    ns: 'setting',
                    version: state.latestVersion,
                  })}
                </Text>
                <ActionIcon
                  aria-label={t('devices.cliUpdate.update', { ns: 'setting' })}
                  disabled={cli.requesting}
                  icon={DownloadIcon}
                  loading={cli.requesting}
                  size={'small'}
                  title={t('devices.cliUpdate.update', { ns: 'setting' })}
                  onClick={() => confirm('cli', true)}
                />
              </>
            )}
            {(!state?.latestVersion || cli.view === 'timedOut') && cli.view !== 'unsupported' && (
              <Button
                loading={cli.requesting || cli.refreshing}
                size={'small'}
                variant={'ghost'}
                onClick={() =>
                  cli.view === 'timedOut' && operation
                    ? confirm('cli', operation.kind === 'update', true)
                    : cli.check()
                }
              >
                {cli.view === 'timedOut'
                  ? t('devices.cliUpdate.retryCommand', { ns: 'setting' })
                  : t('checkForUpdates', { ns: 'common' })}
              </Button>
            )}
            {state && !state.latestVersion && cli.view === 'ready' && (
              <Button
                disabled={cli.requesting}
                size={'small'}
                variant={'ghost'}
                onClick={() => confirm('cli')}
              >
                {t('devices.cliUpdate.restart', { ns: 'setting' })}
              </Button>
            )}
            {cli.view === 'failed' && operation && (
              <Button
                size={'small'}
                variant={'ghost'}
                onClick={() => confirm('cli', operation.kind === 'update', true)}
              >
                {t('devices.cliUpdate.retryCommand', { ns: 'setting' })}
              </Button>
            )}
          </>
        )}
      </Flexbox>
      {disabledReason && (
        <Text fontSize={12} type={'secondary'}>
          {disabledReason}
        </Text>
      )}
      {status && (
        <Text
          fontSize={12}
          type={
            ['failed', 'timedOut', 'unavailable'].includes(cli.view) || !!errorDetails
              ? 'danger'
              : 'secondary'
          }
        >
          {status}
        </Text>
      )}
      {cli.view === 'unsupported' && (
        <Text fontSize={12} type={'secondary'}>
          {t('devices.cliUpdate.bootstrap', { ns: 'setting' })}
        </Text>
      )}
      {errorDetails && (
        <Popover
          placement={'bottomLeft'}
          trigger={'click'}
          content={
            <Text
              style={{ maxWidth: 400, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
              type={'danger'}
            >
              {errorDetails}
            </Text>
          }
        >
          <Button size={'small'} variant={'ghost'}>
            {t('devices.cliUpdate.showDetails', { ns: 'setting' })}
          </Button>
        </Popover>
      )}
    </Flexbox>
  );
};

export const renderAdminChannelUpdate = (
  device: AdminDeviceDetail,
  target: AdminDeviceTarget,
  view: ConnectionView,
  hasCliChannel: boolean,
) => <ChannelActions device={device} hasCliChannel={hasCliChannel} target={target} view={view} />;
