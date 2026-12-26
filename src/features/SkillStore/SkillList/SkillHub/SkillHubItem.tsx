'use client';

import type { SkillHubListItem } from '@lobechat/types';
import { ActionIcon, Avatar, Block, createModal, Flexbox, Icon, Tag } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { t as translate } from 'i18next';
import { ArrowRightIcon, DownloadIcon } from 'lucide-react';
import { lazy, memo, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { itemStyles } from '../style';
import { skillHubItemStyles } from './style';

const SkillHubDetail = lazy(() => import('./SkillHubDetail'));

const openSkillHubDetailModal = (slug: string, siteUrl?: string) =>
  createModal({
    content: (
      <Suspense fallback={<div style={{ height: '100%' }} />}>
        <SkillHubDetail siteUrl={siteUrl} slug={slug} />
      </Suspense>
    ),
    footer: null,
    styles: { content: { height: 'calc(100dvh - 200px)', overflow: 'hidden', padding: 0 } },
    title: translate('skillStore.skillHub.detailTitle', { ns: 'setting' }),
    width: 960,
  });

interface SkillHubItemProps {
  item: SkillHubListItem;
  /** Registry site, for the detail panel's "View on SkillHub" link. */
  siteUrl?: string;
}

/**
 * One registry skill: name, summary, publisher, downloads and labels. The name
 * (and the chevron) open the detail panel, where installing lives.
 */
const SkillHubItem = memo<SkillHubItemProps>(({ item, siteUrl }) => {
  const { t } = useTranslation('setting');

  const open = () => openSkillHubDetailModal(item.slug, siteUrl);

  return (
    <Flexbox className={itemStyles.container} gap={0}>
      <Block
        horizontal
        align={'center'}
        gap={12}
        paddingBlock={12}
        paddingInline={12}
        variant={'outlined'}
      >
        <Avatar avatar={item.displayName} shape={'square'} size={40} style={{ flex: 'none' }} />
        <Flexbox flex={1} gap={4} style={{ minWidth: 0, overflow: 'hidden' }}>
          <button {...stylex.props(skillHubItemStyles.title)} type="button" onClick={open}>
            {item.displayName}
          </button>
          {item.summary && <span className={itemStyles.description}>{item.summary}</span>}
          <div {...stylex.props(skillHubItemStyles.meta)}>
            {item.owner && (
              <span {...stylex.props(skillHubItemStyles.metaItem)}>{item.owner.displayName}</span>
            )}
            <span {...stylex.props(skillHubItemStyles.metaItem)}>
              <Icon icon={DownloadIcon} size={12} />
              {item.stats.downloads}
            </span>
            {item.labels.length > 0 && (
              <span {...stylex.props(skillHubItemStyles.labels)}>
                {item.labels.slice(0, 2).map((label) => (
                  <Tag key={label} size={'small'} variant={'borderless'}>
                    {label}
                  </Tag>
                ))}
              </span>
            )}
          </div>
        </Flexbox>
        <ActionIcon
          aria-label={t('skillStore.skillHub.openDetail')}
          icon={ArrowRightIcon}
          size={'small'}
          title={t('skillStore.skillHub.openDetail')}
          onClick={open}
        />
      </Block>
    </Flexbox>
  );
});

SkillHubItem.displayName = 'SkillHubItem';

export default SkillHubItem;
