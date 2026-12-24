'use client';

import type { NasBindingItem } from '@lobechat/types';
import {
  Alert,
  Button,
  confirmModal,
  createModal,
  Empty,
  Flexbox,
  Tag,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { Plus } from 'lucide-react';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { NasSourceOption } from '@/services/nas';
import { nasActions, nasSelectors, useNasStore } from '@/store/nas';
import { sx } from '@/styles/sx';

import { openNasBindModal } from './BindModal';
import { styles } from './style';
import {
  baseName,
  bindingMetaParts,
  bindingStatusTag,
  displayBindingPath,
  errorMessageOf,
  formatDurationMs,
  isActiveStatus,
} from './utils';

const SKIPPED_PREVIEW_COUNT = 2;

interface BindingRowProps {
  binding: NasBindingItem;
  busy: boolean;
  knowledgeBaseId: string;
  source?: NasSourceOption;
}

const BindingRow = memo<BindingRowProps>(({ binding, busy, knowledgeBaseId, source }) => {
  const { t, i18n } = useTranslation('file');
  const active = isActiveStatus(binding.status);
  const tag = bindingStatusTag(binding.status, Boolean(binding.lastSyncAt));
  const stats = binding.stats;
  const skippedFiles = stats?.skippedFiles ?? [];
  const skippedPreview = skippedFiles.slice(0, SKIPPED_PREVIEW_COUNT);
  const skippedRest = skippedFiles.length - skippedPreview.length;

  // Same narrowing as the sync card: typed key unions + an options bag.
  const translate = t as unknown as (key: string, options?: Record<string, unknown>) => string;

  const run = async (write: () => Promise<void>) => {
    try {
      await write();
    } catch (error) {
      toast.error(errorMessageOf(error) || t('nas.manage.error'));
    }
  };

  const remove = () =>
    confirmModal({
      cancelText: t('cancel', { ns: 'common' }),
      content: t('nas.manage.removeContent', {
        path: displayBindingPath(source?.basePath, binding.path),
      }),
      okButtonProps: { danger: true },
      okText: t('nas.manage.removeConfirm'),
      onOk: async () => {
        try {
          await nasActions.deleteBinding(binding.id, knowledgeBaseId);
          toast.success(t('nas.manage.removed'));
        } catch (error) {
          toast.error(errorMessageOf(error) || t('nas.manage.error'));
        }
      },
      title: t('nas.manage.removeTitle'),
    });

  return (
    <div {...sx(styles.bindingCard, binding.status === 'paused' && styles.bindingCardPaused)}>
      <div {...sx(styles.bindingHead)}>
        <div {...sx(styles.bindingInfo)}>
          <div {...sx(styles.bindingTitleRow)}>
            <span {...sx(styles.nasBadge)}>NAS</span>
            <span {...sx(styles.bindingName)}>{binding.sourceName ?? binding.sourceId}</span>
            <span {...sx(styles.mono)}>{displayBindingPath(source?.basePath, binding.path)}</span>
            <Tag color={tag.color} size={'small'}>
              {translate(tag.key)}
            </Tag>
          </div>
          <div {...sx(styles.bindingMeta)}>
            {bindingMetaParts(binding, translate, i18n.language).join(' · ')}
          </div>
        </div>

        <div {...sx(styles.bindingActions)}>
          {binding.status === 'paused' ? (
            <Button
              disabled={busy}
              size={'small'}
              onClick={() => void run(() => nasActions.resumeBinding(binding.id, knowledgeBaseId))}
            >
              {t('nas.manage.resume')}
            </Button>
          ) : (
            <Button
              disabled={busy || binding.status === 'syncing' || binding.status === 'pending'}
              size={'small'}
              onClick={() => void run(() => nasActions.syncNowBinding(binding.id, knowledgeBaseId))}
            >
              {t('nas.manage.syncNow')}
            </Button>
          )}
          {binding.status !== 'paused' && (
            <Button
              disabled={busy}
              size={'small'}
              onClick={() => void run(() => nasActions.pauseBinding(binding.id, knowledgeBaseId))}
            >
              {t('nas.manage.pause')}
            </Button>
          )}
          <Button danger disabled={busy} size={'small'} variant={'text'} onClick={remove}>
            {t('nas.manage.remove')}
          </Button>
        </div>
      </div>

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
        <div {...sx(styles.bindingStats)}>
          <span>
            {t('nas.manage.statsImportedLabel')}{' '}
            <span {...sx(styles.bindingStatValue)}>{binding.fileCount}</span>
          </span>
          <span>
            {t('nas.manage.statsUpdatedLabel')}{' '}
            <span {...sx(styles.bindingStatValue)}>{stats.updated}</span>
          </span>
          <span>
            {t('nas.sync.statsRemoved')}{' '}
            <span {...sx(styles.bindingStatValue)}>{stats.removed}</span>
          </span>
          <span {...sx(styles.statsStripMuted)}>
            {t('nas.sync.statsSkipped')}{' '}
            <span {...sx(styles.bindingStatValue)}>{stats.skipped}</span>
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
          type={'warning'}
          variant={'soft'}
          description={
            <>
              {skippedPreview.map((file) => (
                <div key={file.path}>
                  {t('nas.manage.skippedAlertText', { file: baseName(file.path) })}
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

BindingRow.displayName = 'NasBindingRow';

const ManageModal = memo<{ knowledgeBaseId: string }>(({ knowledgeBaseId }) => {
  const { t } = useTranslation('file');
  const { close } = useModalContext();
  nasActions.useFetchBindings(knowledgeBaseId);
  nasActions.useFetchSources();
  const bindings = useNasStore(nasSelectors.getBindings(knowledgeBaseId));
  const sources = useNasStore(nasSelectors.getSources);
  const pendingIds = useNasStore((s) => s.pendingBindingIds);

  const pending = useMemo(() => new Set(pendingIds), [pendingIds]);

  return (
    <>
      <Flexbox gap={12} paddingBlock={12} paddingInline={20}>
        <div {...sx(styles.manageCard)}>
          <div {...sx(styles.cardHead)}>
            <div {...sx(styles.cardHeaderText)}>
              <span {...sx(styles.manageTitle)}>{t('nas.manage.title')}</span>
              <span {...sx(styles.manageDesc)}>{t('nas.manage.desc')}</span>
            </div>
            <Button
              icon={Plus}
              size={'small'}
              variant={'primary'}
              onClick={() => openNasBindModal({ knowledgeBaseId })}
            >
              {t('nas.manage.addBinding')}
            </Button>
          </div>

          {!bindings ? null : bindings.length === 0 ? (
            <Empty
              description={t('nas.manage.emptyDesc')}
              title={t('nas.manage.empty')}
              action={{
                label: t('nas.manage.addBinding'),
                onClick: () => openNasBindModal({ knowledgeBaseId }),
              }}
            />
          ) : (
            <div {...sx(styles.bindingList)}>
              {bindings.map((binding) => (
                <BindingRow
                  binding={binding}
                  busy={pending.has(binding.id)}
                  key={binding.id}
                  knowledgeBaseId={knowledgeBaseId}
                  source={sources?.find((item) => item.id === binding.sourceId)}
                />
              ))}
            </div>
          )}
        </div>
      </Flexbox>

      <Flexbox
        horizontal
        align={'center'}
        gap={8}
        justify={'flex-end'}
        paddingBlock={12}
        paddingInline={20}
      >
        <Button onClick={close}>{t('close', { ns: 'common' })}</Button>
      </Flexbox>
    </>
  );
});

ManageModal.displayName = 'NasManageModal';

const ManageModalTitle = memo(() => {
  const { t } = useTranslation('file');

  return (
    <Flexbox gap={2} style={{ minWidth: 0 }}>
      <span>{t('nas.manage.title')}</span>
      <span {...sx(styles.modalSub)}>{t('nas.manage.desc')}</span>
    </Flexbox>
  );
});

ManageModalTitle.displayName = 'NasManageModalTitle';

export const openNasManageModal = ({ knowledgeBaseId }: { knowledgeBaseId: string }): void => {
  createModal({
    content: <ManageModal knowledgeBaseId={knowledgeBaseId} />,
    footer: null,
    maskClosable: true,
    styles: { content: { padding: 0 } },
    title: <ManageModalTitle />,
    width: 860,
  });
};
