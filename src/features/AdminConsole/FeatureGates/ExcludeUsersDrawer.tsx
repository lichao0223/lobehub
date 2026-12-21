'use client';

import type { AdminConsoleFeatureGateId } from '@lobechat/types';
import {
  Button,
  Center,
  Checkbox,
  Drawer,
  Empty,
  Flexbox,
  SearchBar,
  Spin,
  Text,
} from '@lobehub/ui';
import { useDebounce } from 'ahooks';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/Avatar';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { useAdminUsers } from '../hooks/useAdminUsers';
import { userDisplayName } from '../UserManagement/utils';
import { styles } from './style';
import { GATE_COPY } from './utils';

/** One page is enough for the picker; the search narrows anything past it. */
const USER_PAGE_SIZE = 50;

interface ExcludeUsersContentProps {
  excludeUserIds: string[];
  /** Resolves `true` once the server saved; a failed save leaves the drawer open. */
  onSave: (userIds: string[]) => Promise<boolean>;
}

/**
 * The picker body: search, check candidates, save.
 *
 * Only user ids leave this component — the names and emails on screen come from
 * `listUsers` on every open and are never stored.
 */
export const ExcludeUsersContent = memo<ExcludeUsersContentProps>(({ excludeUserIds, onSave }) => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounce(keyword, { wait: 300 }).trim();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(excludeUserIds));
  const [saving, setSaving] = useState(false);

  const params = useMemo(
    () => ({
      page: 1,
      pageSize: USER_PAGE_SIZE,
      q: debouncedKeyword || undefined,
      role: 'user' as const,
    }),
    [debouncedKeyword],
  );

  const { data, error, isLoading } = useAdminUsers(params);

  // Admins always keep access, so they are never offered as exceptions even if
  // a row slips through the query filter.
  const candidates = useMemo(
    () => (data?.items ?? []).filter((user) => user.role !== 'admin'),
    [data?.items],
  );

  const toggle = (userId: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });

  const save = async () => {
    // Saving an empty selection is how a list is cleared again — only an
    // in-flight save blocks a second click.
    if (saving) return;

    setSaving(true);
    try {
      await onSave([...selected]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div {...sx(styles.drawerContent)}>
      <Flexbox gap={4}>
        <Text weight={500}>
          {t('featureGates.exclude.selectedCount', { count: selected.size })}
        </Text>
        <Text fontSize={12} type={'secondary'}>
          {t('featureGates.exclude.adminNote')}
        </Text>
      </Flexbox>

      <SearchBar
        allowClear
        placeholder={t('featureGates.exclude.searchPlaceholder')}
        value={keyword}
        variant={'filled'}
        onInputChange={setKeyword}
      />

      <div {...sx(styles.candidateList)}>
        {isLoading && candidates.length === 0 ? (
          <Center height={160}>
            <Spin />
          </Center>
        ) : error ? (
          <Text fontSize={12} type={'secondary'}>
            {t('featureGates.exclude.loadFailed')}
          </Text>
        ) : candidates.length === 0 ? (
          <Empty description={t('featureGates.exclude.empty')} />
        ) : (
          candidates.map((user) => {
            const name = userDisplayName(user);
            return (
              <div
                key={user.id}
                {...sx(styles.candidateRow, { minHeight: tokens.listRowHeight })}
                onClick={() => toggle(user.id)}
              >
                <div onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    aria-label={name}
                    checked={selected.has(user.id)}
                    onChange={() => toggle(user.id)}
                  />
                </div>
                <Avatar avatar={user.avatar} size={28} title={name} />
                <div {...sx(styles.candidateText)}>
                  <Text ellipsis fontSize={13} weight={500}>
                    {name}
                  </Text>
                  <Text ellipsis fontSize={12} type={'secondary'}>
                    {user.email ?? '—'}
                  </Text>
                </div>
              </div>
            );
          })
        )}
      </div>

      <Button block loading={saving} type={'primary'} onClick={() => void save()}>
        {t('featureGates.exclude.save')}
      </Button>
    </div>
  );
});

ExcludeUsersContent.displayName = 'AdminFeatureGateExcludeContent';

interface ExcludeUsersDrawerProps {
  excludeUserIds: string[];
  gateId: AdminConsoleFeatureGateId | null;
  onClose: () => void;
  onSave: (userIds: string[]) => Promise<boolean>;
}

const ExcludeUsersDrawer = memo<ExcludeUsersDrawerProps>(
  ({ gateId, excludeUserIds, onClose, onSave }) => {
    const { t } = useTranslation('adminConsole');
    const copy = gateId ? GATE_COPY[gateId] : null;

    return (
      <Drawer
        open={Boolean(gateId)}
        placement={'right'}
        title={copy ? t('featureGates.exclude.drawerTitle', { name: t(copy.nameKey) }) : undefined}
        width={480}
        onClose={onClose}
      >
        {gateId ? (
          <ExcludeUsersContent excludeUserIds={excludeUserIds} key={gateId} onSave={onSave} />
        ) : null}
      </Drawer>
    );
  },
);

ExcludeUsersDrawer.displayName = 'AdminFeatureGateExcludeDrawer';

export default ExcludeUsersDrawer;
