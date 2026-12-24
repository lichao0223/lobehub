'use client';

import { isDesktop } from '@lobechat/const';
import type { SelectOption, SelectOptionGroup, SelectOptions } from '@lobehub/ui';
import { Flexbox, Icon, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { LockIcon, ServerIcon } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveWorkspaceId } from '@/business/client/hooks/useActiveWorkspaceId';
import type { BusinessCreateAgentCloudHost } from '@/business/client/hooks/useBusinessCreateAgentCloudHost';
import { ICON_SIZE } from '@/const/iconSize';
import { useDeviceSelectOptions } from '@/features/DeviceManager/useDeviceSelectOptions';
import { useScopedDeviceList } from '@/features/DeviceManager/useScopedDeviceList';
import { ExecutionTargetIcon } from '@/features/ExecutionTargetPicker';
import { useDensityTokens } from '@/styles/density';
import { densityTokens } from '@/styles/density.stylex';

import {
  type CreateAgentDevice,
  resolveCreateAgentDeviceOptions,
  resolveCreateAgentDevicePool,
  type SelectedAgentDevice,
} from './createDevice';

const styles = stylex.create({
  deviceGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: densityTokens['--lobe-density-space-sm'],
  },
  empty: {
    paddingBlock: densityTokens['--lobe-density-space-xs'],
    paddingInline: densityTokens['--lobe-density-space-sm'],
  },
  group: {
    display: 'flex',
    flexDirection: 'column',
    gap: densityTokens['--lobe-density-space-sm'],
  },
  groupHeading: {
    paddingInline: densityTokens['--lobe-density-space-xs'],
  },
  icon: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillSecondary,
    borderRadius: cssVar.borderRadius,
    color: cssVar.colorText,
    display: 'flex',
    flexShrink: 0,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  iconLocked: {
    color: cssVar.colorTextTertiary,
  },
  row: {
    alignItems: 'center',
    backgroundColor: {
      ':hover': cssVar.colorFillQuaternary,
      'default': 'transparent',
    },
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadiusLG,
    borderStyle: 'solid',
    borderWidth: 1,
    columnGap: densityTokens['--lobe-density-space-base'],
    cursor: 'pointer',
    display: 'flex',
    paddingBlock: densityTokens['--lobe-density-space-md'],
    paddingInline: densityTokens['--lobe-density-space-base'],
    textAlign: 'start',
    width: '100%',
  },
  rowOn: {
    backgroundColor: {
      ':hover': cssVar.colorFillTertiary,
      'default': cssVar.colorFillTertiary,
    },
    borderColor: cssVar.colorPrimary,
  },
});

interface DeviceRowOptions {
  checked: boolean;
  children: ReactNode;
  disabled?: boolean;
  identifier: string;
  onLocked?: () => void;
  onSelect: () => void;
}

interface DeviceFieldProps {
  /** How this deployment offers the cloud host row; the form reads it once for the field. */
  cloudHost: BusinessCreateAgentCloudHost;
  onChange: (value: CreateAgentDevice) => void;
  onSelectDevice: (device: SelectedAgentDevice) => void;
  selectedDeviceId?: string;
  value: CreateAgentDevice;
}

const isGroupOption = (
  option: SelectOption<string> | SelectOptionGroup<string>,
): option is SelectOptionGroup<string> => 'options' in option;

/**
 * Where the new agent runs, as a group of rows that each say what they give.
 * The cloud host row follows the deployment: chosen like any other row where
 * the account may have one; listed but locked, with the plan that includes it,
 * where it may not — the form is where every new agent passes, so it is where
 * the host is seen, and a click on the locked row opens the way to get one;
 * absent where the deployment has none.
 *
 * Existing devices follow the auto row. The list is the same pool the agent's
 * runs can reach (`devicePoolForAgent`, scope-aware), so a machine shared to
 * the workspace is pickable from a personal agent too.
 */
const DeviceField = ({
  cloudHost,
  onChange,
  onSelectDevice,
  selectedDeviceId,
  value,
}: DeviceFieldProps) => {
  const { t } = useTranslation(['setting', 'chat']);
  const tokens = useDensityTokens();
  const options = resolveCreateAgentDeviceOptions(isDesktop, cloudHost.state);
  const locked = cloudHost.state === 'locked' ? 'cloudHost' : undefined;

  const workspaceId = useActiveWorkspaceId();
  const workspaceAgent = !!workspaceId;
  const {
    data: scopedDevices,
    error: deviceListError,
    isLoading: devicesLoading,
  } = useScopedDeviceList(workspaceAgent ? 'workspace' : 'personal');
  const devices = useMemo(
    () => resolveCreateAgentDevicePool(scopedDevices, workspaceAgent, workspaceId ?? undefined),
    [scopedDevices, workspaceAgent, workspaceId],
  );
  const deviceOptions = useDeviceSelectOptions(devices, selectedDeviceId);

  // Arrow keys move among the rows that can be chosen, skipping the locked row
  // and the offline disclosure.
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0;
    if (!step) return;

    const container = event.currentTarget.closest<HTMLElement>('[data-device-field]');
    const rows = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('[data-device]:not([aria-disabled="true"])') ??
        [],
    );
    if (rows.length === 0) return;

    const index = rows.indexOf(event.currentTarget);
    const next =
      rows[
        index === -1 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length
      ];
    event.preventDefault();
    next.click();
    next.focus();
  };

  // Plain buttons with `aria-pressed` inside one group: the offline disclosure
  // is a button too, and a button may not sit inside a `radiogroup`.
  const renderRow = ({
    checked,
    children,
    disabled,
    identifier,
    onLocked,
    onSelect,
  }: DeviceRowOptions) => (
    <button
      aria-disabled={disabled || undefined}
      aria-pressed={checked}
      data-device={identifier}
      key={identifier}
      type={'button'}
      {...stylex.props(styles.row, checked && styles.rowOn)}
      onKeyDown={handleKeyDown}
      onClick={() => {
        if (disabled) onLocked?.();
        else onSelect();
      }}
    >
      {children}
    </button>
  );

  const renderRowContent = (option: CreateAgentDevice) => {
    const isLocked = option === locked;
    const on = !selectedDeviceId && option === value;

    return renderRow({
      checked: on,
      children: (
        <>
          <span {...stylex.props(styles.icon, isLocked && styles.iconLocked)}>
            {option === 'cloudHost' ? (
              <Icon icon={ServerIcon} size={ICON_SIZE.md} />
            ) : (
              <ExecutionTargetIcon size={ICON_SIZE.md} target={option} />
            )}
          </span>
          <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
            <Flexbox horizontal align={'center'} gap={8}>
              <Text
                fontSize={tokens.fontSize}
                lineHeight={`${tokens.lineHeight}px`}
                type={isLocked ? 'secondary' : undefined}
                weight={500}
              >
                {t(`settingAgent.device.${option}.title`)}
              </Text>
              {isLocked && (
                <Tag size={'small'} style={{ flex: 'none' }}>
                  <Flexbox horizontal align={'center'} gap={4}>
                    <Icon icon={LockIcon} />
                    {t('settingAgent.device.cloudHost.locked')}
                  </Flexbox>
                </Tag>
              )}
            </Flexbox>
            <Text fontSize={12} type={'secondary'}>
              {t(`settingAgent.device.${option}.desc`)}
            </Text>
          </Flexbox>
        </>
      ),
      disabled: isLocked,
      identifier: option,
      onLocked: cloudHost.onLocked,
      onSelect: () => onChange(option),
    });
  };

  const renderDeviceRow = (option: SelectOption<string>) => {
    const on = option.value === selectedDeviceId;

    return renderRow({
      checked: on,
      children: (
        <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
          {option.label}
          {on && (
            <Text fontSize={12} type={'secondary'}>
              {t('settingAgent.device.existing.selectedDesc')}
            </Text>
          )}
        </Flexbox>
      ),
      identifier: `device:${option.value}`,
      onSelect: () => {
        const device = devices.find((item) => item.deviceId === option.value);
        if (!device) return;
        onSelectDevice({
          deviceId: device.deviceId,
          scope: device.scope,
          visibility: device.visibility ?? undefined,
        });
      },
    });
  };

  const renderDeviceOptions = (items: SelectOptions) =>
    items.map((option) => {
      if (!isGroupOption(option)) return renderDeviceRow(option);
      return (
        <Fragment key={'offline-devices'}>
          {option.label}
          {option.options.map((item) => renderDeviceRow(item))}
        </Fragment>
      );
    });

  const emptyLabel = devicesLoading
    ? t('heteroAgent.executionTarget.loading', { ns: 'chat' })
    : deviceListError
      ? t('heteroAgent.executionTarget.loadFailed', { ns: 'chat' })
      : t(
          workspaceAgent
            ? 'settingAgent.device.existing.emptyWorkspace'
            : 'settingAgent.device.existing.empty',
        );

  const existingDevices = (
    <div
      aria-label={t('settingAgent.device.existing.title')}
      role={'group'}
      {...stylex.props(styles.deviceGroup)}
    >
      <div {...stylex.props(styles.groupHeading)}>
        <Text fontSize={12} type={'secondary'} weight={500}>
          {t('settingAgent.device.existing.title')}
        </Text>
      </div>
      {devices.length === 0 ? (
        <div {...stylex.props(styles.empty)}>
          <Text fontSize={12} type={'secondary'}>
            {emptyLabel}
          </Text>
        </div>
      ) : (
        renderDeviceOptions(deviceOptions)
      )}
    </div>
  );

  // Existing devices sit right after the auto row, wherever the deployment
  // puts auto (a cloud host leads the list when the account can choose one).
  const autoIndex = options.indexOf('auto');
  const rowsBeforeExisting = options.slice(0, autoIndex < 0 ? 0 : autoIndex + 1);
  const rowsAfterExisting = options.slice(autoIndex < 0 ? 0 : autoIndex + 1);

  return (
    <Flexbox gap={tokens.spaceXs}>
      <Text fontSize={tokens.fontSize} lineHeight={`${tokens.lineHeight}px`} type={'secondary'}>
        {t('settingAgent.device.label')}
      </Text>
      <div
        data-device-field
        aria-label={t('settingAgent.device.label')}
        role={'group'}
        {...stylex.props(styles.group)}
      >
        {rowsBeforeExisting.map((option) => renderRowContent(option))}
        {existingDevices}
        {rowsAfterExisting.map((option) => renderRowContent(option))}
      </div>
    </Flexbox>
  );
};

export default DeviceField;
