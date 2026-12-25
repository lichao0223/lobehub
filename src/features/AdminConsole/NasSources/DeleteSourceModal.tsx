'use client';

import type { NasSourceItemView } from '@lobechat/types';
import {
  Alert,
  Button,
  createModal,
  Flexbox,
  ModalFooter,
  Text,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { t as translate } from 'i18next';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { NasSourceDeleteImpact } from '@/services/adminConsole';
import { sx } from '@/styles/sx';

import { nasSourcesService } from './service';
import { styles } from './style';
import { displayBindingPath, errorMessageOf } from './utils';

interface DeleteSourceFormProps {
  onDeleted?: () => Promise<unknown> | void;
  source: NasSourceItemView;
}

export const DeleteSourceForm = memo<DeleteSourceFormProps>(({ source, onDeleted }) => {
  const { t } = useTranslation('adminConsole');
  const { close } = useModalContext();

  const [impact, setImpact] = useState<NasSourceDeleteImpact | undefined>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    nasSourcesService
      .getDeleteImpact(source.id)
      .then((result) => {
        if (cancelled) return;
        setImpact(result);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(errorMessageOf(error));
        setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [source.id]);

  const remove = async () => {
    if (!impact || deleting) return;

    setDeleting(true);
    try {
      await nasSourcesService.remove(source.id);
      toast.success(t('nasSources.delete.deleted'));
      await onDeleted?.();
      close();
    } catch (error) {
      toast.error(errorMessageOf(error) || t('nasSources.error.generic'));
    } finally {
      setDeleting(false);
    }
  };

  const name = impact?.sourceName ?? source.name;
  const host = impact?.host ?? source.host;
  const share = impact?.share ?? source.share;
  const bindings = impact?.bindings ?? [];
  const basePath = source.basePath ?? '';

  return (
    <>
      <Flexbox gap={10}>
        <div {...sx(styles.deleteIntro)}>
          {loading
            ? t('nasSources.delete.loading')
            : loadFailed
              ? t('nasSources.delete.impactFailed')
              : bindings.length === 0
                ? t('nasSources.delete.introEmpty', { host, name, share })
                : t('nasSources.delete.intro', {
                    count: bindings.length,
                    host,
                    name,
                    share,
                  })}
        </div>

        {loadFailed && (
          <Alert
            showIcon
            description={loadError || t('nasSources.error.generic')}
            title={t('nasSources.delete.impactFailedTitle')}
            type={'error'}
            variant={'soft'}
          />
        )}

        {!loading && !loadFailed && bindings.length > 0 && (
          <div aria-label={t('nasSources.delete.bindingsAria')} {...sx(styles.bindingList)}>
            {bindings.map((binding) => (
              <div key={`${binding.knowledgeBaseId}:${binding.path}`} {...sx(styles.bindingCard)}>
                <Text weight={500}>{binding.knowledgeBaseName}</Text>
                <span {...sx(styles.bindingMeta)}>
                  <span {...sx(styles.mono)}>{displayBindingPath(basePath, binding.path)}</span>
                  {' · '}
                  {t('nasSources.delete.bindingFiles', { count: binding.fileCount })}
                </span>
              </div>
            ))}
          </div>
        )}

        <Alert
          showIcon
          description={t('nasSources.delete.warningDesc')}
          title={t('nasSources.delete.warningTitle')}
          type={'warning'}
          variant={'soft'}
        />
      </Flexbox>

      <ModalFooter>
        <Flexbox flex={1} />
        <Button disabled={deleting} onClick={close}>
          {t('cancel', { ns: 'common' })}
        </Button>
        <Button
          disabled={loading || loadFailed}
          loading={deleting}
          variant={'destructive'}
          onClick={() => void remove()}
        >
          {t('delete', { ns: 'common' })}
        </Button>
      </ModalFooter>
    </>
  );
});

DeleteSourceForm.displayName = 'AdminNasSourceDeleteForm';

export const openDeleteSourceModal = ({
  source,
  onDeleted,
}: {
  onDeleted?: () => Promise<unknown> | void;
  source: NasSourceItemView;
}): void => {
  createModal({
    content: <DeleteSourceForm source={source} onDeleted={onDeleted} />,
    footer: null,
    title: translate('nasSources.delete.title', { ns: 'adminConsole' }),
    width: 'min(94vw, 520px)',
  });
};
