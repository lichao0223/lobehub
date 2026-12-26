'use client';

import type { SkillHubListItem } from '@lobechat/types';
import { Center, Flexbox, Select, Text } from '@lobehub/ui';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import AsyncError from '@/components/AsyncError';
import { normalizeAsyncError } from '@/libs/swr/normalizeError';
import { useToolStore } from '@/store/tool';

import Empty from '../Empty';
import Loading from '../Loading';
import MasonicGrid from '../MasonicGrid';
import VirtuosoLoading from '../VirtuosoLoading';
import SkillHubItem from './SkillHubItem';
import { useSkillHubLabels } from './useSkillHubLabels';
import { useSkillHubList } from './useSkillHubList';

interface SkillHubListProps {
  /** Raw search text; the list hook debounces it before asking the registry. */
  keywords?: string;
  siteUrl?: string;
}

const getItemKey = (item: SkillHubListItem) => item.slug;

/**
 * The SkillHub tab: the company registry's skill catalogue.
 *
 * A search replaces cursor pagination (the registry's search endpoint has no
 * cursor), a label narrows both, and scrolling to the end walks the next cursor
 * page. Failures stay inside this tab — the store's other tabs are unaffected.
 */
const SkillHubList = memo<SkillHubListProps>(({ keywords, siteUrl }) => {
  const { t } = useTranslation(['setting', 'common']);
  const [label, setLabel] = useState<string>();

  // Installed state drives the detail panel's "Installed" button.
  const useFetchAgentSkills = useToolStore((s) => s.useFetchAgentSkills);
  useFetchAgentSkills(true);

  const labels = useSkillHubLabels();
  const { error, hasMore, isLoading, items, loadMore, retry, totalCount } = useSkillHubList({
    keywords,
    label,
  });

  const search = keywords?.trim();
  const isSearching = Boolean(search);
  const normalizedError = normalizeAsyncError(error);
  const errorMessage =
    normalizedError.status === 429
      ? t('skillStore.rateLimited')
      : (normalizedError.rawMessage ?? t('skillStore.skillHub.loadFailed'));

  const labelOptions = labels.map((item) => ({
    label: `${item.label} (${item.count})`,
    value: item.label,
  }));

  const renderContent = () => {
    if (items.length === 0 && isLoading) return <Loading />;

    // Only take over the whole surface when there is nothing to show: a failed
    // next page must not wipe the pages already loaded.
    if (error && items.length === 0) {
      return (
        <div style={{ padding: 16 }}>
          <AsyncError description={errorMessage} error={error} onRetry={retry} />
        </div>
      );
    }

    if (items.length === 0) {
      return (
        <Empty
          action={null}
          description={
            isSearching
              ? t('skillStore.skillHub.emptySearch', { keyword: search })
              : t('skillStore.skillHub.empty')
          }
        />
      );
    }

    const renderFooter = () => {
      if (isLoading) return <VirtuosoLoading />;
      if (error) {
        return (
          <div style={{ padding: 16 }}>
            <AsyncError error={error} variant={'inline'} onRetry={retry} />
          </div>
        );
      }
      if (hasMore || isSearching) return <div style={{ height: 16 }} />;
      return (
        <Center padding={16}>
          <Text fontSize={12} type={'secondary'}>
            {t('skillStore.skillHub.reachedEnd')}
          </Text>
        </Center>
      );
    };

    return (
      <MasonicGrid
        footer={renderFooter()}
        getKey={getItemKey}
        items={items}
        renderItem={(item) => <SkillHubItem item={item} siteUrl={siteUrl} />}
        onEndReached={loadMore}
      />
    );
  };

  return (
    <Flexbox height={'100%'}>
      <Flexbox horizontal align={'center'} gap={8} paddingBlock={8} paddingInline={16}>
        <Select
          allowClear
          filterOption
          showSearch
          aria-label={t('skillStore.skillHub.labelFilter')}
          options={labelOptions}
          placeholder={t('skillStore.skillHub.allLabels')}
          size={'small'}
          style={{ width: 200 }}
          value={label}
          onChange={(value) => setLabel((value as string) || undefined)}
        />
        {!isSearching && totalCount !== undefined && (
          <Text fontSize={12} type={'secondary'}>
            {t('skillStore.skillHub.total', { count: totalCount })}
          </Text>
        )}
      </Flexbox>
      {renderContent()}
    </Flexbox>
  );
});

SkillHubList.displayName = 'SkillHubList';

export default SkillHubList;
