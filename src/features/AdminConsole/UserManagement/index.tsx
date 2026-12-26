'use client';

import type { AdminUserBulkResult, AdminUserBulkSkipCode } from '@lobechat/types';
import {
  Button,
  Center,
  Checkbox,
  Empty,
  Flexbox,
  Pagination,
  SearchBar,
  Segmented,
  Spin,
  Text,
  toast,
} from '@lobehub/ui';
import { useDebounce } from 'ahooks';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { adminConsoleService } from '@/services/adminConsole';
import { useUserStore } from '@/store/user';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { useAdminUsers } from '../hooks/useAdminUsers';
import { openBulkActionModal } from './BulkActionModal';
import { styles, USER_LIST_COLUMNS } from './style';
import UserDetailDrawer from './UserDetailDrawer';
import UserRow from './UserRow';

type UserFilter = 'all' | 'admin' | 'banned';

const PAGE_SIZE = 20;

const UserManagement = memo(() => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const currentUserId = useUserStore((state) => state.user?.id);

  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounce(keyword, { wait: 300 }).trim();
  const [filter, setFilter] = useState<UserFilter>('all');
  const [page, setPage] = useState(1);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());

  const params = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      q: debouncedKeyword || undefined,
      role: filter === 'admin' ? ('admin' as const) : undefined,
      status: filter === 'banned' ? ('banned' as const) : undefined,
    }),
    [debouncedKeyword, filter, page],
  );

  const { data, error, isLoading, mutate } = useAdminUsers(params);
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const hasFilters = Boolean(debouncedKeyword) || filter !== 'all';

  // Selection is per row and only the current page can be acted on: a filter,
  // search or page change hides the others without touching the set.
  const selectableIds = items
    .filter((user) => user.role !== 'admin' && user.id !== currentUserId)
    .map((user) => user.id);
  const selectedOnPage = selectableIds.filter((id) => selectedIds.has(id));
  const allSelected = selectableIds.length > 0 && selectedOnPage.length === selectableIds.length;

  const resetFilters = () => {
    setKeyword('');
    setFilter('all');
    setPage(1);
  };

  const onToggleSelect = useCallback((userId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }, []);

  const onToggleAll = () =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of selectableIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const runBulk = async (action: () => Promise<AdminUserBulkResult>) => {
    try {
      const result = await action();
      const summary = t('users.bulk.result', {
        skipped: result.skipped.length,
        succeeded: result.succeeded.length,
      });

      if (result.skipped.length === 0) {
        toast.success(summary);
      } else {
        // One line per skip code, so the admin sees why rows were left alone.
        const counts = new Map<AdminUserBulkSkipCode, number>();
        for (const { code } of result.skipped) counts.set(code, (counts.get(code) ?? 0) + 1);
        const detail = [...counts]
          .map(([code, count]) => t(`users.bulk.skip.${code}`, { count }))
          .join('；');
        toast.warning(`${summary} · ${detail}`);
      }

      setSelectedIds(new Set());
      await mutate();
    } catch (error) {
      toast.error(t('users.error.generic'));
      throw error;
    }
  };

  const openBulk = (action: 'ban' | 'delete') => {
    const userIds = selectedOnPage;
    const count = userIds.length;
    if (count === 0) return;

    if (action === 'ban') {
      openBulkActionModal({
        description: t('users.bulk.banHint'),
        okText: t('users.bulk.banOk', { count }),
        onSubmit: (reason) => runBulk(() => adminConsoleService.bulkBanUsers({ reason, userIds })),
        placeholder: t('users.bulk.banReasonPlaceholder'),
        title: t('users.bulk.banTitle', { count }),
      });
      return;
    }

    const word = t('users.bulk.deleteWord');
    openBulkActionModal({
      confirmWord: word,
      description: t('users.bulk.deleteHint', { count, word }),
      okText: t('users.bulk.deleteOk', { count }),
      onSubmit: () => runBulk(() => adminConsoleService.bulkDeleteUsers(userIds)),
      placeholder: word,
      title: t('users.bulk.deleteTitle', { count }),
    });
  };

  return (
    <>
      <NavHeader>
        <Text weight={500}>{t('users.title')}</Text>
      </NavHeader>
      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        <Flexbox gap={16}>
          <Flexbox horizontal align={'center'} gap={12} justify={'space-between'} wrap={'wrap'}>
            <SearchBar
              allowClear
              placeholder={t('users.searchPlaceholder')}
              style={{ maxWidth: 320, minWidth: 220 }}
              value={keyword}
              variant={'filled'}
              onInputChange={(value) => {
                setKeyword(value);
                setPage(1);
              }}
            />
            <Flexbox horizontal align={'center'} gap={12}>
              <Segmented
                size={'small'}
                value={filter}
                options={[
                  { label: t('users.filter.all'), value: 'all' },
                  { label: t('users.filter.admin'), value: 'admin' },
                  { label: t('users.filter.banned'), value: 'banned' },
                ]}
                onChange={(value) => {
                  setFilter(value as UserFilter);
                  setPage(1);
                }}
              />
              <Text fontSize={12} type={'secondary'}>
                {t('users.total', { count: total })}
              </Text>
            </Flexbox>
          </Flexbox>

          {selectedOnPage.length > 0 && (
            <div {...sx(styles.bulkBar)}>
              <Text fontSize={13} weight={500}>
                {t('users.bulk.selected', { count: selectedOnPage.length })}
              </Text>
              <Button
                size={'small'}
                onClick={() => runBulk(() => adminConsoleService.bulkUnbanUsers(selectedOnPage))}
              >
                {t('users.bulk.unban')}
              </Button>
              <Button size={'small'} onClick={() => openBulk('ban')}>
                {t('users.bulk.ban')}
              </Button>
              <Button danger size={'small'} onClick={() => openBulk('delete')}>
                {t('users.bulk.delete')}
              </Button>
              <Button size={'small'} variant={'text'} onClick={() => setSelectedIds(new Set())}>
                {t('users.bulk.clear')}
              </Button>
            </div>
          )}

          <Flexbox>
            <div {...sx(styles.headerRow, { gridTemplateColumns: USER_LIST_COLUMNS })}>
              <div>
                <Checkbox
                  aria-label={t('users.select.all')}
                  checked={allSelected}
                  disabled={selectableIds.length === 0}
                  indeterminate={selectedOnPage.length > 0 && !allSelected}
                  onChange={onToggleAll}
                />
              </div>
              <span>{t('users.column.user')}</span>
              <span>{t('users.column.account')}</span>
              <span>{t('users.column.role')}</span>
              <span>{t('users.column.status')}</span>
              <span>{t('users.column.lastActive')}</span>
              <span />
            </div>

            {isLoading && items.length === 0 ? (
              <Center height={240}>
                <Spin />
              </Center>
            ) : error ? (
              <Empty
                action={<Button onClick={() => void mutate()}>{t('users.empty.clear')}</Button>}
                description={t('users.error.generic')}
                title={t('users.empty.title')}
              />
            ) : items.length === 0 ? (
              <Empty
                description={t('users.empty.description')}
                title={t('users.empty.title')}
                action={
                  hasFilters && <Button onClick={resetFilters}>{t('users.empty.clear')}</Button>
                }
              />
            ) : (
              items.map((user) => {
                const selectable = user.role !== 'admin' && user.id !== currentUserId;
                return (
                  <UserRow
                    key={user.id}
                    selectable={selectable}
                    selected={selectedIds.has(user.id)}
                    user={user}
                    disabledHint={
                      selectable
                        ? undefined
                        : t(user.role === 'admin' ? 'users.select.admin' : 'users.select.self')
                    }
                    onSelect={setSelectedUserId}
                    onToggleSelect={onToggleSelect}
                  />
                );
              })
            )}
          </Flexbox>

          {total > PAGE_SIZE && (
            <Pagination
              align={'end'}
              current={page}
              pageSize={PAGE_SIZE}
              showSizeChanger={false}
              total={total}
              onChange={(nextPage) => setPage(nextPage)}
            />
          )}
        </Flexbox>
      </SettingContainer>

      <UserDetailDrawer
        userId={selectedUserId}
        onChanged={() => void mutate()}
        onClose={() => setSelectedUserId(null)}
      />
    </>
  );
});

UserManagement.displayName = 'AdminUserManagement';

export default UserManagement;
