import { type ItemType } from '@lobehub/ui';
import { createStaticStyles, cssVar, Flexbox, Icon, SearchBar, stopPropagation } from '@lobehub/ui';
import { ChevronRight, ExternalLink, Settings, Store, UserRoundPlus } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ICON_SIZE } from '@/const/iconSize';
import { useFeatureGateEnabled } from '@/features/AdminConsole/FeatureGates/useFeatureGates';
import { ScrollSignalProvider } from '@/features/ChatInput/ActionBar/Tools/ScrollSignalContext';
import ToolsList, { toolsListStyles } from '@/features/ChatInput/ActionBar/Tools/ToolsList';
import { getAgentPickerManageLibraryPath } from '@/features/Marketplace/paths';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { densityVars } from '@/styles/densityVars';

import Empty from './Empty';

const filterItems = (items: ItemType[], keyword: string): ItemType[] => {
  const lower = keyword.toLowerCase();

  return items
    .map((item) => {
      if (!item) return null;

      if (item.type === 'group' && 'children' in item && item.children) {
        const filtered = item.children.filter((child) => {
          if (!child) return false;
          const key = String(child.key || '').toLowerCase();
          return (
            key.includes(lower) ||
            ('searchText' in child && String(child.searchText).toLowerCase().includes(lower))
          );
        });
        if (filtered.length === 0) return null;
        return { ...item, children: filtered };
      }

      if (item.type === 'divider') return item;

      const key = String('key' in item ? item.key : '').toLowerCase();
      return key.includes(lower) ? item : null;
    })
    .filter(Boolean) as ItemType[];
};

const styles = createStaticStyles(({ css }) => ({
  footer: css`
    padding: 4px;
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  header: css`
    padding-block: ${densityVars.spaceSm};
    padding-inline: 8px;
    border-block-end: 1px solid ${cssVar.colorFill};
    background: transparent;
  `,
  scroller: css`
    overflow: hidden auto;
  `,
  trailingIcon: css`
    opacity: 0.5;
  `,
}));

interface PopoverContentProps {
  items: ItemType[];
  manageSkills?: boolean;
  onClose?: () => void;
  onConnectForAgent?: () => void;
  onOpenStore?: () => void;
  toolsOnly?: boolean;
}

const PopoverContent = memo<PopoverContentProps>((props) => {
  const { items, manageSkills, onClose, onConnectForAgent, onOpenStore, toolsOnly } = props;
  const { t } = useTranslation('setting');
  const navigate = useWorkspaceAwareNavigate();
  const isMarketplaceEnabled = useFeatureGateEnabled('marketplace');
  const [searchKeyword, setSearchKeyword] = useState('');

  const filteredItems = useMemo(
    () => (searchKeyword ? filterItems(items, searchKeyword) : items),
    [items, searchKeyword],
  );

  const isEmpty = filteredItems.length === 0;

  return (
    <Flexbox style={{ maxHeight: 500, width: '100%' }}>
      <div className={styles.header} onClick={stopPropagation}>
        <SearchBar
          allowClear
          placeholder={t(toolsOnly ? 'tools.picker.search' : 'tools.search')}
          size="small"
          style={{ flex: 1 }}
          value={searchKeyword}
          variant="borderless"
          onChange={(e) => setSearchKeyword(e.target.value)}
          onKeyDown={stopPropagation}
        />
      </div>
      <ScrollSignalProvider className={styles.scroller} style={{ flex: 1 }}>
        {isEmpty ? <Empty /> : <ToolsList items={filteredItems} />}
      </ScrollSignalProvider>
      {isMarketplaceEnabled ? (
        <div className={styles.footer}>
          {onConnectForAgent ? (
            <div
              className={toolsListStyles.item}
              role="button"
              tabIndex={0}
              onClick={onConnectForAgent}
            >
              <div className={toolsListStyles.itemIcon}>
                <Icon icon={UserRoundPlus} size={ICON_SIZE.xl} />
              </div>
              <div className={toolsListStyles.itemContent}>
                {t('settingAgent.tools.connection.connectForAgent')}
              </div>
              <Icon className={styles.trailingIcon} icon={ChevronRight} size={ICON_SIZE.md} />
            </div>
          ) : null}
          {onOpenStore ? (
            <div className={toolsListStyles.item} role="button" tabIndex={0} onClick={onOpenStore}>
              <div className={toolsListStyles.itemIcon}>
                <Icon icon={Store} size={ICON_SIZE.xl} />
              </div>
              <div className={toolsListStyles.itemContent}>{t('skillStore.title')}</div>
              <Icon className={styles.trailingIcon} icon={ChevronRight} size={ICON_SIZE.md} />
            </div>
          ) : null}
          <div
            className={toolsListStyles.item}
            role="button"
            tabIndex={0}
            onClick={() => {
              onClose?.();
              navigate(getAgentPickerManageLibraryPath(manageSkills ? 'skills' : 'tools'));
            }}
          >
            <div className={toolsListStyles.itemIcon}>
              <Icon icon={Settings} size={ICON_SIZE.xl} />
            </div>
            <div className={toolsListStyles.itemContent}>
              {t(toolsOnly ? 'tools.picker.management' : 'tools.plugins.management')}
            </div>
            <Icon className={styles.trailingIcon} icon={ExternalLink} size={ICON_SIZE.md} />
          </div>
        </div>
      ) : null}
    </Flexbox>
  );
});

PopoverContent.displayName = 'PopoverContent';

export default PopoverContent;
