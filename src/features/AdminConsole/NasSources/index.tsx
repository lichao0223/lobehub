'use client';

import type { NasSourceItemView } from '@lobechat/types';
import { Alert, Button, Center, Empty, Flexbox, Spin, Tag, Text } from '@lobehub/ui';
import { HardDrive, Plus, RefreshCw } from 'lucide-react';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { useAdminNasSources } from '../hooks/useAdminNasSources';
import { openDeleteSourceModal } from './DeleteSourceModal';
import { openSourceFormModal } from './SourceFormModal';
import { styles } from './style';
import {
  displayBasePath,
  displayHostPort,
  formatRelativeTime,
  rowSyncStats,
  statusColor,
  statusLabelKey,
  summarizeSources,
  toRow,
} from './utils';

const SourceRow = memo<{
  last: boolean;
  onDelete: (source: NasSourceItemView) => void;
  onEdit: (source: NasSourceItemView) => void;
  source: NasSourceItemView;
}>(({ last, onDelete, onEdit, source }) => {
  const { t, i18n } = useTranslation('adminConsole');
  const row = toRow(source);
  const stats = rowSyncStats(row);
  const lastSyncAt = row.lastSyncAt;
  const paused = source.status === 'error';

  return (
    <div {...sx(styles.row, last && styles.rowLast)}>
      <div {...sx(styles.cell)}>
        <Text ellipsis weight={500}>
          {source.name}
        </Text>
        <span {...sx(styles.sub)}>
          {t('nasSources.row.basePath')}{' '}
          <span {...sx(styles.mono)}>{displayBasePath(source.basePath)}</span>
        </span>
      </div>

      <div {...sx(styles.cell)}>
        <span {...sx(styles.mono)}>{displayHostPort(source)}</span>
        <span {...sx(styles.sub, styles.mono)}>{source.share}</span>
      </div>

      <div>
        <Tag color={statusColor(source.status)} size={'small'}>
          {t(statusLabelKey(source.status))}
        </Tag>
      </div>

      <div {...sx(styles.cell)}>
        {lastSyncAt ? (
          <>
            <span>{formatRelativeTime(lastSyncAt, i18n.language)}</span>
            {stats && (
              <span {...sx(styles.sub)}>
                {t('nasSources.row.syncStats', {
                  added: stats.added,
                  removed: stats.removed,
                  updated: stats.updated,
                })}
              </span>
            )}
          </>
        ) : (
          <span {...sx(styles.sub)}>{t('nasSources.row.neverSynced')}</span>
        )}
        {paused && (
          <span {...sx(styles.sub, styles.errorText)}>{t('nasSources.row.syncPaused')}</span>
        )}
      </div>

      <div {...sx(styles.actions)}>
        <Button
          aria-label={t('nasSources.actions.editAria', { name: source.name })}
          size={'small'}
          onClick={() => onEdit(source)}
        >
          {t('nasSources.actions.edit')}
        </Button>
        <Button
          danger
          aria-label={t('nasSources.actions.deleteAria', { name: source.name })}
          size={'small'}
          type={'text'}
          onClick={() => onDelete(source)}
        >
          {t('nasSources.actions.delete')}
        </Button>
      </div>
    </div>
  );
});

SourceRow.displayName = 'AdminNasSourceRow';

const NasSources = memo(() => {
  const { t, i18n } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const { data, error, isLoading, mutate } = useAdminNasSources();

  const sources = useMemo(() => data ?? [], [data]);
  const summary = useMemo(() => summarizeSources(sources), [sources]);
  const failedSources = useMemo(
    () => sources.filter((source) => source.status === 'error'),
    [sources],
  );

  const refresh = useCallback(() => {
    void mutate();
  }, [mutate]);

  const onEdit = useCallback(
    (source: NasSourceItemView) => openSourceFormModal({ onSaved: () => mutate(), source }),
    [mutate],
  );

  const onDelete = useCallback(
    (source: NasSourceItemView) => openDeleteSourceModal({ onDeleted: () => mutate(), source }),
    [mutate],
  );

  const onAdd = useCallback(() => openSourceFormModal({ onSaved: () => mutate() }), [mutate]);

  return (
    <>
      <NavHeader
        right={
          <Flexbox horizontal align={'center'} gap={8}>
            <Button icon={RefreshCw} size={'small'} onClick={refresh}>
              {t('nasSources.action.refresh')}
            </Button>
            <Button icon={Plus} size={'small'} type={'primary'} onClick={onAdd}>
              {t('nasSources.list.add')}
            </Button>
          </Flexbox>
        }
      >
        <Text weight={500}>{t('nasSources.title')}</Text>
      </NavHeader>

      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        {isLoading && !data ? (
          <Center height={320}>
            <Spin />
          </Center>
        ) : error && !data ? (
          <Empty
            description={t('nasSources.error.loadFailed')}
            title={t('nasSources.title')}
            action={
              <Button
                onClick={() => {
                  void mutate();
                }}
              >
                {t('nasSources.error.retry')}
              </Button>
            }
          />
        ) : (
          <>
            {sources.length === 0 ? (
              <div {...sx(styles.card)}>
                <Empty
                  description={t('nasSources.empty.desc')}
                  icon={HardDrive}
                  title={t('nasSources.empty.title')}
                  action={
                    <Button icon={Plus} type={'primary'} onClick={onAdd}>
                      {t('nasSources.list.add')}
                    </Button>
                  }
                />
              </div>
            ) : (
              <div {...sx(styles.card)}>
                <div {...sx(styles.cardHeader)}>
                  <div {...sx(styles.cardHeaderText)}>
                    <span {...sx(styles.cardTitle)}>{t('nasSources.list.title')}</span>
                    <span {...sx(styles.cardDesc)}>{t('nasSources.list.desc')}</span>
                  </div>
                  <div {...sx(styles.statsStrip)}>
                    <span>{t('nasSources.summary.total', { count: summary.total })}</span>
                    <span {...sx(styles.statsOk)}>
                      {t('nasSources.summary.ok', { count: summary.ok })}
                    </span>
                    <span {...sx(styles.statsError)}>
                      {t('nasSources.summary.error', { count: summary.error })}
                    </span>
                    <span>{t('nasSources.summary.untested', { count: summary.untested })}</span>
                  </div>
                </div>

                <div {...sx(styles.headerRow)}>
                  <span>{t('nasSources.columns.name')}</span>
                  <span>{t('nasSources.columns.hostShare')}</span>
                  <span>{t('nasSources.columns.status')}</span>
                  <span>{t('nasSources.columns.lastSync')}</span>
                  <span style={{ textAlign: 'right' }}>{t('nasSources.columns.actions')}</span>
                </div>

                {sources.map((source, index) => (
                  <SourceRow
                    key={source.id}
                    last={index === sources.length - 1}
                    source={source}
                    onDelete={onDelete}
                    onEdit={onEdit}
                  />
                ))}
              </div>
            )}

            {failedSources.map((source) => (
              <Alert
                showIcon
                key={source.id}
                title={t('nasSources.error.sourceTitle', { name: source.name })}
                type={'error'}
                variant={'soft'}
                description={t('nasSources.error.sourceDesc', {
                  host: source.host,
                  rawError: source.lastError || t('nasSources.status.error'),
                  time:
                    formatRelativeTime(source.lastCheckedAt, i18n.language) ||
                    t('nasSources.row.neverTested'),
                })}
              />
            ))}

            <Alert
              showIcon
              description={t('nasSources.hint.desc')}
              title={t('nasSources.hint.title')}
              type={'warning'}
              variant={'soft'}
            />
          </>
        )}
      </SettingContainer>
    </>
  );
});

NasSources.displayName = 'AdminNasSources';

export default NasSources;
