import type { SkillHubListItem } from '@lobechat/types';
import { uniqBy } from 'es-toolkit/compat';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useClientDataSWR } from '@/libs/swr';
import { skillHubService } from '@/services/skillHub';

/** Cards per page; the registry caps a page at 100. */
export const SKILLHUB_PAGE_SIZE = 24;
/** Typing a term should not fire one request per keystroke. */
export const SKILLHUB_SEARCH_DEBOUNCE_MS = 300;

interface SkillHubPage {
  items: SkillHubListItem[];
  nextCursor?: null | string;
  totalCount?: number;
}

/** Stable identity so the derived item list is not recomputed on every render. */
const NO_PAGES: SkillHubPage[] = [];

const useDebouncedValue = <T>(value: T, delay: number) => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (delay <= 0) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
};

export interface UseSkillHubListParams {
  /** Overridable so tests do not wait out the typing debounce. */
  debounceMs?: number;
  keywords?: string;
  label?: string;
}

/**
 * One cursor page at a time, accumulated per (search term · label).
 *
 * Cursor pagination cannot be addressed by page number, so the walk is kept as
 * the chain of pages already fetched: the next request takes the last page's
 * `nextCursor`, and only `loadMore` extends the chain. Switching back to a
 * previous search / label repaints its pages without asking the registry again.
 * A search replaces the walk because the registry's `searchSkills` has no cursor.
 */
export const useSkillHubList = ({
  debounceMs = SKILLHUB_SEARCH_DEBOUNCE_MS,
  keywords,
  label,
}: UseSkillHubListParams = {}) => {
  const query = useDebouncedValue((keywords ?? '').trim(), debounceMs);
  const filterKey = JSON.stringify([query, label ?? '']);

  const [pagesByFilter, setPagesByFilter] = useState<Record<string, SkillHubPage[]>>({});
  // Pages the user asked to see, owned by the filter they were asked for: a new
  // filter starts at one page even while `pagesByFilter` still holds old walks.
  const [wanted, setWanted] = useState({ count: 1, filterKey });

  const pages = pagesByFilter[filterKey] ?? NO_PAGES;
  const wantedCount = wanted.filterKey === filterKey ? wanted.count : 1;
  const nextCursor = pages.at(-1)?.nextCursor;
  const hasMore = pages.length === 0 || Boolean(nextCursor);
  const shouldFetch = pages.length < wantedCount && hasMore;

  const key = shouldFetch
    ? (['skillHub/list', filterKey, pages.length, nextCursor ?? ''] as const)
    : null;

  const fetchPage = useCallback(async (): Promise<SkillHubPage> => {
    if (query) {
      const result = await skillHubService.searchSkills({
        label,
        limit: SKILLHUB_PAGE_SIZE,
        query,
      });
      // The router answers a value or throws; an empty response is a protocol
      // failure, not "no results", so it must reach the error state.
      if (!result) throw new Error('SkillHub returned no search results');
      return { items: result.items, nextCursor: null };
    }

    const result = await skillHubService.listSkills({
      cursor: nextCursor ?? undefined,
      label,
      limit: SKILLHUB_PAGE_SIZE,
    });
    if (!result) throw new Error('SkillHub returned no skill list');

    return {
      items: result.items,
      nextCursor: result.nextCursor ?? null,
      totalCount: result.totalCount,
    };
  }, [label, nextCursor, query]);

  const { data, error, isLoading, mutate } = useClientDataSWR<SkillHubPage>(key, fetchPage, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });

  useEffect(() => {
    if (!data || !shouldFetch) return;
    const pageIndex = pages.length;

    setPagesByFilter((prev) => {
      const current = prev[filterKey] ?? [];
      // Only ever extend the walk: a revalidation of a page already shown must
      // not append it a second time.
      if (current.length !== pageIndex) return prev;
      return { ...prev, [filterKey]: [...current, data] };
    });
  }, [data, filterKey, pages.length, shouldFetch]);

  const items = useMemo(
    () =>
      uniqBy(
        pages.flatMap((page) => page.items),
        (item) => item.slug,
      ),
    [pages],
  );

  const loadMore = useCallback(() => {
    // A failed page must not be retried by scrolling: that hides the error from
    // the footer and can hammer a rate-limited registry. Retry owns recovery.
    if (error || isLoading || !hasMore) return;
    setWanted({ count: wantedCount + 1, filterKey });
  }, [error, filterKey, hasMore, isLoading, wantedCount]);

  const retry = useCallback(() => {
    void mutate();
  }, [mutate]);

  return {
    error,
    hasMore,
    isLoading,
    items,
    loadMore,
    retry,
    totalCount: pages[0]?.totalCount,
  };
};
