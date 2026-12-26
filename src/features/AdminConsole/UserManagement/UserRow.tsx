'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import type { AdminUserSummary } from '@lobechat/types';
import { Checkbox, Icon, Tag, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { ChevronRight } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/Avatar';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { styles, USER_LIST_COLUMNS } from './style';
import { formatDateTime, userDisplayName } from './utils';

interface UserRowProps {
  /** Why the checkbox is unavailable; shown as its tooltip. */
  disabledHint?: string;
  onSelect: (userId: string) => void;
  onToggleSelect: (userId: string) => void;
  selectable: boolean;
  selected: boolean;
  user: AdminUserSummary;
}

const UserRow = memo<UserRowProps>(
  ({ user, onSelect, onToggleSelect, selected, selectable, disabledHint }) => {
    const { t } = useTranslation('adminConsole');
    const tokens = useDensityTokens();
    const name = userDisplayName(user);

    return (
      <div
        {...sx(styles.row, {
          gridTemplateColumns: USER_LIST_COLUMNS,
          minHeight: tokens.listRowHeight,
        })}
        aria-label={name}
        role={'button'}
        tabIndex={0}
        onClick={() => onSelect(user.id)}
        onKeyDown={(event) => {
          // Keys pressed on the checkbox belong to it, not to the row.
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(user.id);
          }
        }}
      >
        {/* A disabled button swallows the tooltip, so the hint sits on the wrapper. */}
        <div
          title={selectable ? undefined : disabledHint}
          onClick={(event) => event.stopPropagation()}
        >
          <Checkbox
            aria-label={t('users.select.row', { name })}
            checked={selected}
            disabled={!selectable}
            onChange={() => onToggleSelect(user.id)}
          />
        </div>

        <div {...stylex.props(styles.userCell)}>
          <Avatar avatar={user.avatar} size={32} title={name} />
          <div {...stylex.props(styles.userText)}>
            <Text ellipsis weight={500}>
              {name}
            </Text>
            <Text ellipsis fontSize={12} type={'secondary'}>
              {user.email ?? '—'}
            </Text>
          </div>
        </div>

        <Text ellipsis fontSize={13} type={'secondary'}>
          {user.username ?? '—'}
        </Text>

        <div>
          <Tag color={user.role === 'admin' ? 'warning' : 'default'} size={'small'}>
            {t(user.role === 'admin' ? 'users.role.admin' : 'users.role.user')}
          </Tag>
        </div>

        <div>
          <Tag color={user.banned ? 'error' : 'success'} size={'small'}>
            {t(user.banned ? 'users.status.banned' : 'users.status.active')}
          </Tag>
        </div>

        <Text ellipsis fontSize={13} type={'secondary'}>
          {formatDateTime(user.lastActiveAt)}
        </Text>

        <Icon icon={ChevronRight} size={ICON_SIZE.md} />
      </div>
    );
  },
);

UserRow.displayName = 'AdminUserRow';

export default UserRow;
