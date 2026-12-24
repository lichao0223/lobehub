'use client';

import type { NasBindingItem } from '@lobechat/types';
import { Alert, Button, Progress, Tag, toast } from '@lobehub/ui';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { NasSourceOption } from '@/services/nas';
import { nasActions, nasSelectors, useNasStore } from '@/store/nas';
import { sx } from '@/styles/sx';

import { openNasManageModal } from './ManageModal';
import { styles } from './style';
import {
  autoScanKey,
  baseName,
  bindingStatusTag,
  displayBindingPath,
  errorMessageOf,
  formatDurationMs,
  formatRelativeTime,
  isActiveStatus,
  progressPercent,
} from './utils';

const SKIPPED_PREVIEW_COUNT = 3;

interface BindingCardProps {
  binding: NasBindingItem;
  busy: boolean;
  knowledgeBaseId: string;
  source?: NasSourceOption;
}

/**
 * One NAS binding above the file list: what it is, how far the sync got, and
 * what the last sync did. The 3s polling of an active sync lives in the store.
 */
const BindingCard = memo<BindingCardProps>(({ binding, busy, knowledgeBaseId, source }) => {
  const { t, i18n } = useTranslation('file');
  const active = isActiveStatus(binding.status);
  const tag = bindingStatusTag(binding.status, Boolean(binding.lastSyncAt));
  const stats = binding.stats;
  const skippedFiles = stats?.skippedFiles ?? [];
  const skippedPreview = skippedFiles.slice(0, SKIPPED_PREVIEW_COUNT);
  const skippedRest = skippedFiles.length - skippedPreview.length;

  // The helpers hand back typed key unions; `t`'s overloads do not accept a
  // union plus an options bag, so the call goes through one narrower signature.
  const translate = t as unknown as (key: string, options?: Record<string, unknown>) => string;

  const run = async (write: () => Promise<void>) => {
    try {
      await write();
    } catch (error) {
      toast.error(errorMessageOf(error) || t('nas.manage.error'));
    }
  };

  const syncNow = () => void run(() => nasActions.syncNowBinding(binding.id, knowledgeBaseId));
  const meta = [
    binding.sourceName,
    displayBindingPath(source?.basePath, binding.path),
    binding.lastSyncAt
      ? t('nas.sync.lastSync', { time: formatRelativeTime(binding.lastSyncAt, i18n.language) })
      : undefined,
    t(autoScanKey(binding.frequencyMinutes)),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div {...sx(styles.card)}>
      <div {...sx(styles.cardHead)}>
        <div {...sx(styles.cardHeaderText)}>
          <div {...sx(styles.cardTitle)}>
            {t('nas.sync.title')}
            <Tag color={tag.color} size={'small'}>
              {translate(tag.key)}
            </Tag>
          </div>
          <div {...sx(styles.cardDesc)}>
            <span {...sx(styles.nasBadge)}>NAS</span>
            {` ${meta}`}
          </div>
        </div>

        <div {...sx(styles.actions)}>
          {binding.status === 'idle' && (
            <Button disabled={busy} size={'small'} onClick={syncNow}>
              {t('nas.sync.syncNow')}
            </Button>
          )}
          {binding.status === 'error' && (
            <Button disabled={busy} size={'small'} onClick={syncNow}>
              {t('nas.sync.retry')}
            </Button>
          )}
          {binding.status === 'paused' && (
            <Button
              disabled={busy}
              size={'small'}
              onClick={() => void run(() => nasActions.resumeBinding(binding.id, knowledgeBaseId))}
            >
              {t('nas.sync.resume')}
            </Button>
          )}
          <Button
            disabled={busy}
            size={'small'}
            onClick={() => openNasManageModal({ knowledgeBaseId })}
          >
            {t('nas.sync.manage')}
          </Button>
        </div>
      </div>

      {active && (
        <>
          <div {...sx(styles.progressMeta)}>
            <span>
              {binding.progress && binding.progress.total > 0
                ? t('nas.sync.progressMeta', {
                    done: binding.progress.done,
                    total: binding.progress.total,
                  })
                : t('nas.sync.preparing')}
            </span>
            <span {...sx(styles.progressPercent)}>{`${progressPercent(binding.progress)}%`}</span>
          </div>
          <Progress percent={progressPercent(binding.progress)} showInfo={false} size={'small'} />
          <div {...sx(styles.cardDesc)}>{t('nas.sync.progressHint')}</div>
        </>
      )}

      {binding.status === 'error' && binding.lastError && (
        <Alert
          showIcon
          description={binding.lastError}
          title={t('nas.sync.errorTitle')}
          type={'error'}
          variant={'soft'}
        />
      )}

      {!active && stats && (
        <div {...sx(styles.statsStrip)}>
          <span>
            {t('nas.sync.statsAdded')} <span {...sx(styles.statsStripValue)}>{stats.added}</span>
          </span>
          <span>
            {t('nas.sync.statsUpdated')}{' '}
            <span {...sx(styles.statsStripValue)}>{stats.updated}</span>
          </span>
          <span>
            {t('nas.sync.statsRemoved')}{' '}
            <span {...sx(styles.statsStripValue)}>{stats.removed}</span>
          </span>
          <span {...sx(styles.statsStripMuted)}>
            {t('nas.sync.statsSkipped')}{' '}
            <span {...sx(styles.statsStripValue)}>{stats.skipped}</span>
          </span>
          {stats.durationMs != null && (
            <span {...sx(styles.statsStripMuted)}>
              {t('nas.sync.duration', {
                duration: formatDurationMs(stats.durationMs, translate),
              })}
            </span>
          )}
        </div>
      )}

      {!active && skippedFiles.length > 0 && (
        <Alert
          showIcon
          title={t('nas.sync.skippedAlertTitle', { count: skippedFiles.length })}
          type={'warning'}
          variant={'soft'}
          description={
            <>
              {skippedPreview.map((file) => (
                <div key={file.path}>
                  {t('nas.sync.skippedAlertText', { file: baseName(file.path) })}
                </div>
              ))}
              {skippedRest > 0 && (
                <div {...sx(styles.statsStripMuted)}>
                  {t('nas.sync.skippedAlertMore', { count: skippedRest })}
                </div>
              )}
            </>
          }
        />
      )}
    </div>
  );
});

BindingCard.displayName = 'NasBindingCard';

interface SyncCardProps {
  knowledgeBaseId: string;
}

/** The stack itself, split out so a library without bindings fetches nothing. */
const BindingStack = memo<{ bindings: NasBindingItem[]; knowledgeBaseId: string }>(
  ({ bindings, knowledgeBaseId }) => {
    nasActions.useFetchSources();
    const sources = useNasStore(nasSelectors.getSources);
    const pendingIds = useNasStore((s) => s.pendingBindingIds);
    const pending = useMemo(() => new Set(pendingIds), [pendingIds]);

    return (
      <div {...sx(styles.cardsStack)}>
        {bindings.map((binding) => (
          <BindingCard
            binding={binding}
            busy={pending.has(binding.id)}
            key={binding.id}
            knowledgeBaseId={knowledgeBaseId}
            source={sources?.find((item) => item.id === binding.sourceId)}
          />
        ))}
      </div>
    );
  },
);

BindingStack.displayName = 'NasBindingStack';

/**
 * The NAS sync stack under a library's hero. Renders nothing until the library
 * has a binding, so a library without NAS keeps its previous layout.
 */
const SyncCard = memo<SyncCardProps>(({ knowledgeBaseId }) => {
  nasActions.useFetchBindings(knowledgeBaseId);
  const bindings = useNasStore(nasSelectors.getBindings(knowledgeBaseId));

  if (!bindings || bindings.length === 0) return null;

  return <BindingStack bindings={bindings} knowledgeBaseId={knowledgeBaseId} />;
});

SyncCard.displayName = 'NasSyncCard';

export default SyncCard;
