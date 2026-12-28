import { ICON_SIZE } from '@lobechat/const/iconSize';
import type { AdminDeviceGroup, AdminDeviceGroupMember } from '@lobechat/types';
import { ActionIcon, Icon, Tag, Text, Tooltip } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { ChevronRight, ExternalLink, TrashIcon } from 'lucide-react';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/Avatar';
import { DeviceLoadBar } from '@/features/DeviceManager/DeviceLoadBar';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { platformIcon, platformLabel } from './platform';
import PresenceBadge from './PresenceBadge';
import { DEVICE_LIST_COLUMNS, styles } from './style';
import {
  deviceGroupName,
  deviceGroupPlatform,
  deviceGroupSecondaryName,
  formatAbsolute,
  formatRelative,
  groupOwnerships,
  memberDisplayName,
  memberOwnershipName,
  memberSecondaryName,
  VISIBLE_OWNERSHIPS,
} from './utils';

interface DeviceGroupRowProps {
  group: AdminDeviceGroup;
  /** Open one member's existing single-device detail page. */
  onOpenMember: (member: AdminDeviceGroupMember) => void;
  onRemoveMember: (member: AdminDeviceGroupMember) => void;
}

/**
 * The shared device-card load bar, fed by the group's most recently seen
 * online member (the one whose readings describe the machine now). The
 * component hides itself while that device is offline or stale, so an
 * offline row shows no bar rather than a stale one.
 */
const GroupLoadBar = ({ group }: { group: AdminDeviceGroup }) => {
  const member =
    group.members.find((m) => m.online === 'online') ??
    (group.online === 'online' ? group.members[0] : undefined);

  if (!member) return null;

  return (
    <DeviceLoadBar
      device={{
        channels: Array.from({ length: member.channelCount }, () => ({ connectedAt: '' })),
        deviceId: member.deviceId,
        scope: member.scope,
      }}
    />
  );
};

/**
 * One row = one machine as its owner sees it.
 *
 * The server already grouped the rows by `(owner, machine)` — this component
 * never merges by hostname / platform, so two accounts registering the same
 * physical machine stay two rows. Expanding reveals the underlying
 * registrations, each addressed by its real `(ownerId | workspaceId, deviceId)`
 * pair so the detail page keeps its existing row-key semantics.
 */
const DeviceGroupRow = memo<DeviceGroupRowProps>(({ group, onOpenMember, onRemoveMember }) => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const [expanded, setExpanded] = useState(false);

  const name = deviceGroupName(group);
  const ownerships = groupOwnerships(group);
  const visibleOwnerships = ownerships.slice(0, VISIBLE_OWNERSHIPS);
  const hiddenOwnerships = ownerships.slice(VISIBLE_OWNERSHIPS);
  const platformText = deviceGroupPlatform(group);
  const expandable = group.members.length > 0;

  const toggle = () => {
    if (expandable) setExpanded((value) => !value);
  };

  return (
    <>
      <div
        {...sx(styles.row, {
          gridTemplateColumns: DEVICE_LIST_COLUMNS,
          minHeight: tokens.listRowHeight,
        })}
        aria-expanded={expandable ? expanded : undefined}
        aria-label={name}
        role={'button'}
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggle();
          }
        }}
      >
        <div {...stylex.props(styles.deviceCell)}>
          <span {...stylex.props(styles.deviceIcon)}>{platformIcon(group.platform, 18)}</span>
          <div {...stylex.props(styles.deviceText)}>
            <Text ellipsis weight={500}>
              {name}
            </Text>
            <Text ellipsis fontSize={12} type={'secondary'}>
              {[deviceGroupSecondaryName(group), platformText].filter(Boolean).join(' · ')}
            </Text>
          </div>
        </div>

        <div {...stylex.props(styles.ownershipList)}>
          {visibleOwnerships.map((ownership) => (
            <div key={ownership.key} {...stylex.props(styles.ownership)}>
              <Avatar
                name={ownership.label}
                size={22}
                title={ownership.label}
                avatar={
                  ownership.kind === 'personal'
                    ? (ownership.member.ownerAvatar ?? undefined)
                    : undefined
                }
              />
              <div {...stylex.props(styles.ownerText)}>
                <Text ellipsis fontSize={13}>
                  {ownership.label}
                </Text>
                {ownership.secondary && (
                  <Text ellipsis fontSize={11} type={'secondary'}>
                    {ownership.secondary}
                  </Text>
                )}
              </div>
              {ownership.kind === 'workspace' && ownership.visibility && (
                <Tag color={ownership.visibility === 'public' ? 'blue' : 'default'} size={'small'}>
                  {t(`devices.visibility.${ownership.visibility}`)}
                </Tag>
              )}
            </div>
          ))}
          {hiddenOwnerships.length > 0 && (
            <Tooltip
              title={
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {hiddenOwnerships.map((ownership) => (
                    <span key={ownership.key}>{ownership.label}</span>
                  ))}
                </div>
              }
            >
              <span {...stylex.props(styles.moreOwnerships)}>
                {t('devices.ownership.more', { count: hiddenOwnerships.length })}
              </span>
            </Tooltip>
          )}
        </div>

        <div>
          <div {...stylex.props(styles.ownershipList)}>
            {group.scopes.map((scope) => (
              <Tag color={scope === 'workspace' ? 'purple' : 'default'} key={scope} size={'small'}>
                {t(`devices.scope.${scope}`)}
              </Tag>
            ))}
            <Text fontSize={11} type={'secondary'}>
              {t('devices.group.members', { count: group.memberCount })}
            </Text>
          </div>
        </div>

        {/* The same load readout the owner's card shows, for the group's
            online principal; empty while the machine is offline or stale. */}
        <GroupLoadBar group={group} />

        <PresenceBadge state={group.online} />

        <Tooltip title={formatAbsolute(group.lastSeenAt)}>
          <Text ellipsis fontSize={13} type={'secondary'}>
            {formatRelative(group.lastSeenAt)}
          </Text>
        </Tooltip>

        <Icon
          icon={ChevronRight}
          size={ICON_SIZE.md}
          {...stylex.props(styles.chevron, expanded && styles.chevronOpen)}
        />
      </div>

      {expanded &&
        group.members.map((member) => {
          const memberName = memberDisplayName(member);
          const target = memberOwnershipName(member);
          const open = () => onOpenMember(member);

          return (
            <div
              key={`${member.scope}:${member.workspaceId ?? ''}:${member.deviceId}`}
              {...sx(styles.memberRow, {
                gridTemplateColumns: DEVICE_LIST_COLUMNS,
                minHeight: tokens.listRowHeight,
              })}
            >
              <div {...stylex.props(styles.memberDeviceCell)}>
                <button
                  aria-label={t('devices.member.open', { name: memberName })}
                  {...stylex.props(styles.memberOpenButton)}
                  type={'button'}
                  onClick={open}
                >
                  <span {...stylex.props(styles.deviceIcon)}>
                    {platformIcon(member.platform, 16)}
                  </span>
                  <div {...stylex.props(styles.deviceText)}>
                    <Text ellipsis fontSize={13}>
                      {memberName}
                    </Text>
                    <Text ellipsis fontSize={11} type={'secondary'}>
                      {[
                        memberSecondaryName(member),
                        platformLabel(member.platform, member.architecture),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </div>
                  <Icon icon={ExternalLink} size={ICON_SIZE.sm} />
                </button>
              </div>
              <div {...stylex.props(styles.ownership)}>
                <Text ellipsis fontSize={12}>
                  {target}
                </Text>
                {member.scope === 'workspace' && member.visibility && (
                  <Tag color={member.visibility === 'public' ? 'blue' : 'default'} size={'small'}>
                    {t(`devices.visibility.${member.visibility}`)}
                  </Tag>
                )}
              </div>

              <div>
                <Tag color={member.scope === 'workspace' ? 'purple' : 'default'} size={'small'}>
                  {t(`devices.scope.${member.scope}`)}
                </Tag>
              </div>

              <PresenceBadge state={member.online} />

              <Tooltip title={formatAbsolute(member.lastSeenAt)}>
                <Text ellipsis fontSize={12} type={'secondary'}>
                  {formatRelative(member.lastSeenAt)}
                </Text>
              </Tooltip>

              <div {...stylex.props(styles.memberAction)}>
                <ActionIcon
                  icon={<Icon icon={TrashIcon} />}
                  size={'large'}
                  title={t('devices.member.removeTitle')}
                  variant={'borderless'}
                  aria-label={t('devices.member.remove', {
                    name: memberName,
                    scope: t(`devices.scope.${member.scope}`),
                  })}
                  onClick={() => onRemoveMember(member)}
                />
              </div>
            </div>
          );
        })}

      {expanded && group.membersTruncated && (
        <Text fontSize={12} style={{ paddingBlock: 6, paddingInline: 42 }} type={'secondary'}>
          {t('devices.group.truncated', { count: group.members.length })}
        </Text>
      )}
    </>
  );
});

DeviceGroupRow.displayName = 'AdminDeviceGroupRow';

export default DeviceGroupRow;
