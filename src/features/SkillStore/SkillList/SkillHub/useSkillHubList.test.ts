/** @vitest-environment happy-dom */
import type { SkillHubListItem } from '@lobechat/types';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { skillHubService } from '@/services/skillHub';

import { useSkillHubList } from './useSkillHubList';

vi.mock('@/libs/swr', async () => ({ useClientDataSWR: (await import('swr')).default }));
vi.mock('@/services/skillHub', () => ({
  skillHubService: { listSkills: vi.fn(), searchSkills: vi.fn() },
}));

const item = (slug: string): SkillHubListItem => ({
  displayName: slug,
  labels: [],
  slug,
  stats: { downloads: 0, installs: 0, stars: 0 },
  updatedAt: 0,
});

const listPage = (
  slugs: string[],
  nextCursor: null | string = null,
  totalCount = slugs.length,
) => ({
  items: slugs.map(item),
  nextCursor,
  totalCount,
});

const wrapper = () => {
  const cache = new Map();
  return ({ children }: PropsWithChildren) =>
    createElement(
      SWRConfig,
      { value: { provider: () => cache, shouldRetryOnError: false } },
      children,
    );
};

describe('useSkillHubList', () => {
  beforeEach(() => {
    vi.mocked(skillHubService.listSkills).mockReset();
    vi.mocked(skillHubService.searchSkills).mockReset();
  });

  it('walks the next cursor only when the list asks for another page', async () => {
    vi.mocked(skillHubService.listSkills).mockImplementation(async (params) =>
      params?.cursor ? listPage(['c', 'd'], null, 4) : listPage(['a', 'b'], 'cursor-2', 4),
    );

    const { result } = renderHook(() => useSkillHubList({ debounceMs: 0 }), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.items).toHaveLength(2));
    expect(skillHubService.listSkills).toHaveBeenCalledWith({
      cursor: undefined,
      label: undefined,
      limit: 24,
    });
    expect(result.current.totalCount).toBe(4);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toHaveLength(4));
    expect(skillHubService.listSkills).toHaveBeenLastCalledWith({
      cursor: 'cursor-2',
      label: undefined,
      limit: 24,
    });
    expect(result.current.items.map((entry) => entry.slug)).toEqual(['a', 'b', 'c', 'd']);
    expect(result.current.hasMore).toBe(false);

    // The end of the walk must not ask again.
    act(() => result.current.loadMore());
    expect(skillHubService.listSkills).toHaveBeenCalledTimes(2);
  });

  it('keeps loaded pages when the next page fails and recovers through retry', async () => {
    let failNextPage = true;
    vi.mocked(skillHubService.listSkills).mockImplementation(async (params) => {
      if (params?.cursor && failNextPage) throw new Error('rate limited');
      return params?.cursor ? listPage(['c'], null, 3) : listPage(['a', 'b'], 'cursor-2', 3);
    });

    const { result } = renderHook(() => useSkillHubList({ debounceMs: 0 }), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.items).toHaveLength(2));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.items.map((entry) => entry.slug)).toEqual(['a', 'b']);

    // Scrolling must not silently retry a failed page; Retry owns recovery.
    act(() => result.current.loadMore());
    expect(skillHubService.listSkills).toHaveBeenCalledTimes(2);

    failNextPage = false;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.items).toHaveLength(3));
    expect(result.current.error).toBeUndefined();
  });

  it('replaces the walk with a search, and restores the previous walk when cleared', async () => {
    vi.mocked(skillHubService.listSkills).mockResolvedValue(listPage(['a'], null, 1));
    vi.mocked(skillHubService.searchSkills).mockResolvedValue({ items: [item('search-hit')] });

    const { result, rerender } = renderHook(
      ({ keywords }: { keywords: string }) => useSkillHubList({ debounceMs: 0, keywords }),
      { initialProps: { keywords: '' }, wrapper: wrapper() },
    );

    await waitFor(() => expect(result.current.items[0]?.slug).toBe('a'));

    rerender({ keywords: 'report' });
    await waitFor(() => expect(result.current.items[0]?.slug).toBe('search-hit'));
    expect(skillHubService.searchSkills).toHaveBeenCalledWith({
      label: undefined,
      limit: 24,
      query: 'report',
    });
    expect(result.current.hasMore).toBe(false);

    rerender({ keywords: '' });
    await waitFor(() => expect(result.current.items[0]?.slug).toBe('a'));
    // The previous walk was kept, so clearing the search does not refetch it.
    expect(skillHubService.listSkills).toHaveBeenCalledTimes(1);
  });

  it('debounces typing and only asks for the term the user stopped on', async () => {
    vi.mocked(skillHubService.listSkills).mockResolvedValue(listPage(['a']));
    vi.mocked(skillHubService.searchSkills).mockResolvedValue({ items: [item('hit')] });

    const { result, rerender } = renderHook(
      ({ keywords }: { keywords: string }) => useSkillHubList({ debounceMs: 60, keywords }),
      { initialProps: { keywords: '' }, wrapper: wrapper() },
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    rerender({ keywords: 'r' });
    rerender({ keywords: 're' });
    rerender({ keywords: 'report' });

    await waitFor(() => expect(skillHubService.searchSkills).toHaveBeenCalledTimes(1));
    expect(skillHubService.searchSkills).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'report' }),
    );
  });

  it('passes the label filter and starts again from the first cursor', async () => {
    vi.mocked(skillHubService.listSkills).mockResolvedValue(listPage(['a']));

    const { result, rerender } = renderHook(
      ({ label }: { label?: string }) => useSkillHubList({ debounceMs: 0, label }),
      { initialProps: { label: undefined as string | undefined }, wrapper: wrapper() },
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));

    rerender({ label: '开发' });
    await waitFor(() =>
      expect(skillHubService.listSkills).toHaveBeenLastCalledWith({
        cursor: undefined,
        label: '开发',
        limit: 24,
      }),
    );
  });
});
