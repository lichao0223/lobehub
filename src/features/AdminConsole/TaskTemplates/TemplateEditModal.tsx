'use client';

import type {
  InterestAreaKey,
  TaskTemplateCategory,
  TaskTemplateConnectorSource,
} from '@lobechat/const';
import {
  getConnectorCatalog,
  INTEREST_AREA_KEYS,
  TASK_TEMPLATE_CATEGORIES,
  TASK_TEMPLATE_ICONS,
} from '@lobechat/const';
import type { AdminTaskTemplateConnector } from '@lobechat/types';
import {
  Button,
  createModal,
  Flexbox,
  Input,
  ModalFooter,
  Select,
  Text,
  TextArea,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { connectorValue, emptyDraft, isDraftComplete, type TaskTemplateDraft } from './utils';

/**
 * Connectors are picked from the catalogs the recommendation card resolves
 * against, so the identifier saved here is one a user can actually authorize.
 */
const CONNECTOR_OPTIONS = getConnectorCatalog({ composio: true, lobehub: true }).map((item) => {
  const connector: AdminTaskTemplateConnector =
    item.type === 'lobehub'
      ? { identifier: item.provider.id, required: false, source: 'lobehub' }
      : { identifier: item.serverType.identifier, required: false, source: 'composio' };

  return {
    label: item.type === 'lobehub' ? item.provider.label : item.serverType.label,
    value: connectorValue(connector),
  };
});

const toConnectors = (values: string[], current: AdminTaskTemplateConnector[]) =>
  values.map((value) => {
    const separator = value.indexOf(':');
    const source = value.slice(0, separator) as TaskTemplateConnectorSource;
    const identifier = value.slice(separator + 1);

    // Keep the stored `required` flag: it decides whether the card gates task
    // creation on an authorization the user has not granted yet.
    return (
      current.find((item) => item.source === source && item.identifier === identifier) ?? {
        identifier,
        required: false,
        source,
      }
    );
  });

interface TemplateFormOptions {
  /** `undefined` opens the dialog in add mode. */
  draft?: TaskTemplateDraft;
  /** The dialog only edits the page draft; the page writes it on save. */
  onSave: (draft: TaskTemplateDraft) => void;
}

const TemplateForm = ({ draft: initial, onSave }: TemplateFormOptions) => {
  const { t } = useTranslation('adminConsole');
  const { t: tOnboarding } = useTranslation('onboarding');
  const { close } = useModalContext();

  const [draft, setDraft] = useState<TaskTemplateDraft>(initial ?? emptyDraft());
  const patch = (next: Partial<TaskTemplateDraft>) => setDraft((prev) => ({ ...prev, ...next }));

  const complete = isDraftComplete(draft);

  const save = () => {
    if (!complete) {
      toast.error(t('taskTemplates.edit.missingFields'));
      return;
    }

    onSave(draft);
    close();
  };

  return (
    <>
      <Flexbox gap={16} paddingBlock={8}>
        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.title')}
          </Text>
          <Input
            maxLength={200}
            placeholder={t('taskTemplates.edit.titlePlaceholder')}
            value={draft.title}
            onChange={(event) => patch({ title: event.target.value })}
          />
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.description')}
          </Text>
          <Input
            maxLength={500}
            placeholder={t('taskTemplates.edit.descriptionPlaceholder')}
            value={draft.description}
            onChange={(event) => patch({ description: event.target.value })}
          />
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.instruction')}
          </Text>
          <TextArea
            maxLength={4000}
            placeholder={t('taskTemplates.edit.instructionPlaceholder')}
            rows={5}
            value={draft.instruction}
            onChange={(event) => patch({ instruction: event.target.value })}
          />
          <Text fontSize={12} type={'secondary'}>
            {t('taskTemplates.edit.instructionDesc')}
          </Text>
        </Flexbox>

        <Flexbox horizontal gap={12}>
          <Flexbox flex={1} gap={6}>
            <Text fontSize={13} weight={500}>
              {t('taskTemplates.edit.category')}
            </Text>
            <Select
              value={draft.category}
              options={TASK_TEMPLATE_CATEGORIES.map((category) => ({
                label: t(`taskTemplates.category.${category}`),
                value: category,
              }))}
              onChange={(value) => patch({ category: value as TaskTemplateCategory })}
            />
          </Flexbox>
          <Flexbox flex={1} gap={6}>
            <Text fontSize={13} weight={500}>
              {t('taskTemplates.edit.icon')}
            </Text>
            <Select
              value={draft.icon ?? ''}
              options={[
                { label: t('taskTemplates.edit.iconNone'), value: '' },
                ...TASK_TEMPLATE_ICONS.map((icon) => ({ label: icon, value: icon })),
              ]}
              onChange={(value) => patch({ icon: value ? (value as string) : undefined })}
            />
          </Flexbox>
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.interests')}
          </Text>
          <Select
            mode={'multiple'}
            placeholder={t('taskTemplates.edit.interestsPlaceholder')}
            value={draft.interests}
            options={INTEREST_AREA_KEYS.map((key) => ({
              label: tOnboarding(`interests.area.${key}`),
              value: key,
            }))}
            onChange={(value) => patch({ interests: (value ?? []) as InterestAreaKey[] })}
          />
          <Text fontSize={12} type={'secondary'}>
            {t('taskTemplates.edit.interestsDesc')}
          </Text>
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.cronPattern')}
          </Text>
          <Input
            maxLength={120}
            placeholder={'0 9 * * *'}
            value={draft.cronPattern}
            onChange={(event) => patch({ cronPattern: event.target.value })}
          />
          <Text fontSize={12} type={'secondary'}>
            {t('taskTemplates.edit.cronPatternDesc')}
          </Text>
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('taskTemplates.edit.connectors')}
          </Text>
          <Select
            showSearch
            mode={'multiple'}
            options={CONNECTOR_OPTIONS}
            placeholder={t('taskTemplates.edit.connectorsPlaceholder')}
            value={draft.connectors.map(connectorValue)}
            onChange={(value) =>
              patch({ connectors: toConnectors((value ?? []) as string[], draft.connectors) })
            }
          />
          <Text fontSize={12} type={'secondary'}>
            {t('taskTemplates.edit.connectorsDesc')}
          </Text>
        </Flexbox>
      </Flexbox>

      <ModalFooter>
        <Button type={'fill'} onClick={close}>
          {t('taskTemplates.edit.close')}
        </Button>
        <Button disabled={!complete} type={'primary'} onClick={save}>
          {t('taskTemplates.edit.save')}
        </Button>
      </ModalFooter>
    </>
  );
};

interface OpenTemplateFormOptions extends TemplateFormOptions {
  title: ReactNode;
}

export const openTemplateFormModal = ({ title, ...options }: OpenTemplateFormOptions) =>
  createModal({
    content: <TemplateForm {...options} />,
    footer: null,
    title,
    width: 600,
  });
