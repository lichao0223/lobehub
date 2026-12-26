'use client';

import { Flexbox, SearchBar } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useToolStore } from '@/store/tool';

import { SkillStoreTab } from '../SkillStoreContent';

interface SearchProps {
  activeTab: SkillStoreTab;
  /** The active tab's committed search text, so switching tabs shows its own term. */
  keywords: string;
  onLobeHubSearch: (keywords: string) => void;
  onSkillHubSearch: (keywords: string) => void;
  onSkillSearch: (keywords: string) => void;
}

export const Search = memo<SearchProps>(
  ({ activeTab, keywords, onLobeHubSearch, onSkillHubSearch, onSkillSearch }) => {
    const { t } = useTranslation('setting');

    const isSkillHub = activeTab === SkillStoreTab.SkillHub;

    return (
      <Flexbox horizontal align={'center'} gap={8} justify={'space-between'}>
        <Flexbox flex={1}>
          <SearchBar
            allowClear
            defaultValue={keywords}
            key={activeTab}
            variant="outlined"
            placeholder={
              isSkillHub ? t('skillStore.skillHub.searchPlaceholder') : t('skillStore.search')
            }
            onInputChange={(value) => {
              // SkillHub filters as you type (the hook debounces); the other
              // tabs search on Enter.
              if (isSkillHub) onSkillHubSearch(value);
            }}
            onSearch={(value: string) => {
              if (activeTab === SkillStoreTab.MCP) {
                useToolStore.setState({ mcpSearchKeywords: value });
              } else if (activeTab === SkillStoreTab.Skills) {
                onSkillSearch(value);
              } else if (isSkillHub) {
                onSkillHubSearch(value);
              } else {
                onLobeHubSearch(value);
              }
            }}
          />
        </Flexbox>
      </Flexbox>
    );
  },
);

Search.displayName = 'Search';

export default Search;
