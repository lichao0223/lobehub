'use client';

import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import {
  Button,
  Center,
  confirmModal,
  Empty,
  Flexbox,
  Spin,
  Switch,
  Tag,
  Text,
  toast,
} from '@lobehub/ui';
import dayjs from 'dayjs';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { adminConsoleService } from '@/services/adminConsole';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { useAdminTaskTemplateConfig } from '../hooks/useAdminTaskTemplateConfig';
import { styles } from './style';
import { openTemplateFormModal } from './TemplateEditModal';
import TemplateList from './TemplateList';
import {
  errorCodeOf,
  isDraftComplete,
  type TaskTemplateDraft,
  toDraft,
  toUpdateItem,
} from './utils';

interface PageDraft {
  enabled: boolean;
  items: TaskTemplateDraft[];
}

const TaskTemplates = memo(() => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const { data, error, isLoading, mutate } = useAdminTaskTemplateConfig();

  const [draft, setDraft] = useState<PageDraft | null>(null);
  const [saving, setSaving] = useState(false);

  /**
   * Version of the server row the draft was built from. A refetch that only
   * repeats this version (our own write) must not wipe the admin's draft.
   */
  const draftVersion = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!data) return;
    if (draftVersion.current === data.updatedAt) return;
    draftVersion.current = data.updatedAt;
    setDraft({ enabled: data.enabled, items: data.items.map(toDraft) });
  }, [data]);

  const handleError = useCallback(
    (cause: unknown) => {
      const code = errorCodeOf(cause);

      switch (code) {
        case ADMIN_CONSOLE_ERROR.configConflict: {
          confirmModal({
            cancelText: t('taskTemplates.action.close'),
            content: t('taskTemplates.error.conflictContent'),
            okText: t('taskTemplates.error.conflictRefresh'),
            title: t('taskTemplates.error.conflictTitle'),
            onOk: async () => {
              draftVersion.current = null;
              await mutate();
            },
          });
          break;
        }
        case ADMIN_CONSOLE_ERROR.invalidTaskTemplateCron: {
          toast.error(t('taskTemplates.error.invalidCron'));
          break;
        }
        case ADMIN_CONSOLE_ERROR.invalidTaskTemplateConnector: {
          toast.error(t('taskTemplates.error.invalidConnector'));
          break;
        }
        case ADMIN_CONSOLE_ERROR.duplicateTaskTemplateIdentifier: {
          toast.error(t('taskTemplates.error.duplicateIdentifier'));
          break;
        }
        case ADMIN_CONSOLE_ERROR.duplicateTaskTemplateId: {
          toast.error(t('taskTemplates.error.duplicateId'));
          break;
        }
        case ADMIN_CONSOLE_ERROR.invalidTaskTemplate:
        case ADMIN_CONSOLE_ERROR.invalidStoredTaskTemplates: {
          toast.error(t('taskTemplates.error.invalidTemplate'));
          break;
        }
        default: {
          toast.error(
            code ? t('taskTemplates.error.withCode', { code }) : t('taskTemplates.error.generic'),
          );
        }
      }
    },
    [mutate, t],
  );

  const save = async () => {
    if (!draft) return;
    if (!draft.items.every(isDraftComplete)) {
      toast.error(t('taskTemplates.edit.missingFields'));
      return;
    }

    setSaving(true);
    try {
      const result = await adminConsoleService.updateTaskTemplateConfig({
        enabled: draft.enabled,
        expectedUpdatedAt: data?.updatedAt ?? undefined,
        items: draft.items.map((item) => toUpdateItem(item, draft.items)),
      });
      draftVersion.current = result.updatedAt;
      setDraft({ enabled: result.enabled, items: result.items.map(toDraft) });
      toast.success(t('taskTemplates.action.saved'));
      void mutate();
    } catch (cause) {
      handleError(cause);
    } finally {
      setSaving(false);
    }
  };

  const openAdd = () => {
    openTemplateFormModal({
      title: t('taskTemplates.edit.titleAdd'),
      onSave: (item) =>
        setDraft((prev) => (prev ? { ...prev, items: [...prev.items, item] } : prev)),
    });
  };

  const openEdit = (index: number) => {
    const current = draft?.items[index];
    if (!current) return;

    openTemplateFormModal({
      draft: current,
      title: t('taskTemplates.edit.titleEdit'),
      onSave: (item) =>
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((row, rowIndex) => (rowIndex === index ? item : row)),
              }
            : prev,
        ),
    });
  };

  const remove = (index: number) => {
    const current = draft?.items[index];
    if (!current) return;

    const apply = () =>
      setDraft((prev) =>
        prev ? { ...prev, items: prev.items.filter((_, rowIndex) => rowIndex !== index) } : prev,
      );

    // A row that is not stored yet only exists in the browser draft, so it is
    // removed without a confirmation step.
    if (current.id === undefined) {
      apply();
      return;
    }

    confirmModal({
      cancelText: t('taskTemplates.action.close'),
      content: t('taskTemplates.list.removeContent', { title: current.title }),
      okText: t('taskTemplates.list.remove'),
      title: t('taskTemplates.list.removeTitle'),
      onOk: apply,
    });
  };

  return (
    <>
      <NavHeader
        right={
          draft ? (
            <Button
              loading={saving}
              size={'small'}
              type={'primary'}
              onClick={() => {
                void save();
              }}
            >
              {t('taskTemplates.action.save')}
            </Button>
          ) : null
        }
      >
        <Text weight={500}>{t('taskTemplates.title')}</Text>
      </NavHeader>

      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        {isLoading && !draft ? (
          <Center height={320}>
            <Spin />
          </Center>
        ) : error && !draft ? (
          <Empty
            description={t('taskTemplates.error.loadFailed')}
            title={t('taskTemplates.title')}
            action={
              <Button
                onClick={() => {
                  void mutate();
                }}
              >
                {t('taskTemplates.action.retry')}
              </Button>
            }
          />
        ) : draft ? (
          <Flexbox gap={tokens.sectionGap}>
            <Text fontSize={12} lineHeight={1.6} type={'secondary'}>
              {t('taskTemplates.subtitle')}
            </Text>

            <div {...sx(styles.card)}>
              <div {...sx(styles.cardHeader)}>
                <div {...sx(styles.cardHeaderText)}>
                  <span {...sx(styles.cardTitle)}>{t('taskTemplates.enabled.title')}</span>
                  <span {...sx(styles.cardDesc)}>{t('taskTemplates.enabled.desc')}</span>
                </div>
                <Flexbox horizontal align={'center'} gap={12}>
                  <Tag color={draft.enabled ? 'success' : undefined} size={'small'}>
                    {t(draft.enabled ? 'taskTemplates.enabled.on' : 'taskTemplates.enabled.off')}
                  </Tag>
                  <Switch
                    checked={draft.enabled}
                    onChange={(enabled) => setDraft((prev) => (prev ? { ...prev, enabled } : prev))}
                  />
                </Flexbox>
              </div>

              {draft.enabled ? null : (
                <Text fontSize={12} type={'warning'}>
                  {t('taskTemplates.enabled.offHint')}
                </Text>
              )}

              <Flexbox horizontal gap={8} wrap={'wrap'}>
                <span {...sx(styles.note)}>
                  {data?.updatedAt
                    ? t('taskTemplates.updatedAt', {
                        time: dayjs(data.updatedAt).format('YYYY-MM-DD HH:mm'),
                      })
                    : t('taskTemplates.neverSaved')}
                </span>
                {data?.updatedBy ? (
                  <span {...sx(styles.note)}>
                    {t('taskTemplates.updatedBy', { name: data.updatedBy })}
                  </span>
                ) : null}
              </Flexbox>
            </div>

            <TemplateList
              enabled={draft.enabled}
              items={draft.items}
              onAdd={openAdd}
              onEdit={openEdit}
              onRemove={remove}
            />
          </Flexbox>
        ) : null}
      </SettingContainer>
    </>
  );
});

TaskTemplates.displayName = 'AdminTaskTemplates';

export default TaskTemplates;
