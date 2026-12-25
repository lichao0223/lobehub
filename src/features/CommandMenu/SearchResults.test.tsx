/**
 * @vitest-environment happy-dom
 */
import { cleanup, render } from '@testing-library/react';
import { Command } from 'cmdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FtsSearchResult } from '@/database/repositories/ftsSearch';

import { CommandMenuProvider } from './CommandMenuContext';
import SearchResults from './SearchResults';
import type { ValidSearchType } from './utils/queryParser';

const featureGatesMock = vi.hoisted(() => ({ marketplace: true }));

vi.mock('@/features/AdminConsole/FeatureGates/useFeatureGates', () => ({
  useFeatureGateEnabled: (gate: 'marketplace') => featureGatesMock[gate],
}));

const navigate = vi.fn();

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => navigate,
}));

// Generation topics stay empty here: the menu rows under test all come from the
// search response.
vi.mock('@/store/image', () => ({ useImageStore: () => [] }));
vi.mock('@/store/video', () => ({ useVideoStore: () => [] }));
vi.mock('@/store/image/slices/generationTopic/selectors', () => ({
  generationTopicSelectors: { generationTopics: 'imageTopics' },
}));
vi.mock('@/store/video/slices/generationTopic/selectors', () => ({
  generationTopicSelectors: { generationTopics: 'videoTopics' },
}));
vi.mock('@/components/AgentAvatar', () => ({ default: () => null }));

/** Typed-search entries and result rows are told apart by cmdk's `data-value`. */
const MARKETPLACE_ENTRY_VALUES = [
  'zzz-action-mcp-search-more',
  'zzz-action-plugin-search-more',
  'zzz-action-communityAgent-search-more',
];

const entryFor = (type: ValidSearchType) =>
  document.querySelector(`[data-value="zzz-action-${type}-search-more"]`);

const result = (patch: Partial<FtsSearchResult> & { id: string; type: FtsSearchResult['type'] }) =>
  ({
    createdAt: new Date('2026-01-01'),
    description: null,
    title: patch.id,
    ...patch,
  }) as FtsSearchResult;

const renderSearchResults = ({
  results,
  typeFilter,
}: {
  results: FtsSearchResult[];
  typeFilter?: ValidSearchType;
}) =>
  render(
    <Command>
      <CommandMenuProvider pathname="/" onClose={vi.fn()}>
        <SearchResults
          isLoading={false}
          isRefreshing={false}
          results={results}
          searchError={undefined}
          searchQuery="test"
          typeFilter={typeFilter}
          onClearFilters={vi.fn()}
          onClose={vi.fn()}
          onResultClick={vi.fn()}
          onRetry={vi.fn()}
          onSearchAllScope={vi.fn()}
          onSetTypeFilter={vi.fn()}
          onTypeFilterChange={vi.fn()}
          onVisibleResultCountChange={vi.fn()}
        />
      </CommandMenuProvider>
    </Command>,
  );

const renderedValues = () =>
  Array.from(document.querySelectorAll('[data-value]')).map((node) =>
    node.getAttribute('data-value'),
  );

afterEach(cleanup);

beforeEach(() => {
  featureGatesMock.marketplace = true;
  navigate.mockClear();
});

describe('SearchResults marketplace gate', () => {
  it('offers the marketplace typed searches when the search settles empty', () => {
    renderSearchResults({ results: [] });

    for (const value of MARKETPLACE_ENTRY_VALUES) {
      expect(document.querySelector(`[data-value="${value}"]`)).toBeInTheDocument();
    }
  });

  it('renders no marketplace entry once the gate is closed', () => {
    featureGatesMock.marketplace = false;

    renderSearchResults({ results: [] });

    const values = renderedValues();
    for (const value of MARKETPLACE_ENTRY_VALUES) {
      expect(values).not.toContain(value);
    }
  });

  it('keeps a non-marketplace result and its own "search more" entry when closed', () => {
    featureGatesMock.marketplace = false;

    renderSearchResults({ results: [result({ id: 'agent-1', type: 'agent' })] });

    const values = renderedValues();
    expect(values.some((value) => value?.includes('agent-1'))).toBe(true);
    expect(entryFor('agent')).toBeInTheDocument();
  });

  it('drops marketplace result rows while the gate is closed', () => {
    featureGatesMock.marketplace = false;

    renderSearchResults({
      results: [
        result({ id: 'agent-1', type: 'agent' }),
        result({ id: 'mcp-1', type: 'mcp' }),
        result({ id: 'plugin-1', type: 'plugin' }),
        result({ id: 'community-agent-1', type: 'communityAgent' }),
      ],
    });

    const values = renderedValues();
    expect(values.some((value) => value?.includes('agent-1'))).toBe(true);
    expect(values.some((value) => value?.includes('mcp-1'))).toBe(false);
    expect(values.some((value) => value?.includes('plugin-1'))).toBe(false);
    expect(values.some((value) => value?.includes('community-agent-1'))).toBe(false);
  });

  it('drops marketplace rows of a typed search as well', () => {
    featureGatesMock.marketplace = false;

    renderSearchResults({
      results: [result({ id: 'mcp-1', type: 'mcp' })],
      typeFilter: 'mcp',
    });

    expect(renderedValues().some((value) => value?.includes('mcp-1'))).toBe(false);
  });

  it('keeps marketplace rows when the gate is open', () => {
    renderSearchResults({
      results: [result({ id: 'agent-1', type: 'agent' }), result({ id: 'mcp-1', type: 'mcp' })],
    });

    const values = renderedValues();
    expect(values.some((value) => value?.includes('agent-1'))).toBe(true);
    expect(values.some((value) => value?.includes('mcp-1'))).toBe(true);
  });
});
