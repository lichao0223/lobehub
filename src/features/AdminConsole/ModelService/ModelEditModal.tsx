'use client';

import type { CompanyModel, CompanyModelCapability } from '@lobechat/types';
import { COMPANY_MODEL_CAPABILITIES } from '@lobechat/types';
import {
  Button,
  CheckboxGroup,
  confirmModal,
  createModal,
  Flexbox,
  Input,
  InputNumber,
  ModalFooter,
  Select,
  Switch,
  Text,
  toast,
  useModalContext,
} from '@lobehub/ui';
import type { AiModelReasoningEffortSettings, AiModelType } from 'model-bank';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import ReasoningEffortSettingsField from '@/components/ReasoningEffortSettingsField';

import {
  defaultTemplate,
  isGenerationType,
  matchTemplate,
  pickTemplates,
  stripTypeSpecificFields,
} from './parameterTemplates';
import { capabilityLabelKey, MODEL_TYPES, modelTypeLabelKey } from './utils';

interface ModelFormOptions {
  /** Ids already in the catalog, used to reject a duplicate manual add. */
  existingIds: string[];
  /** `undefined` opens the dialog in add mode. */
  model?: CompanyModel;
  onRemove?: (model: CompanyModel) => void;
  /** Resolves true when the write landed, so the dialog can close. */
  onSave: (model: CompanyModel) => Promise<boolean>;
}

const ModelForm = ({ model, existingIds, onSave, onRemove }: ModelFormOptions) => {
  const { t } = useTranslation('adminConsole');
  const { close } = useModalContext();
  const reasoningEffortLabelId = useId();
  const isEdit = Boolean(model);

  const [name, setName] = useState(model?.name ?? '');
  const [id, setId] = useState(model?.id ?? '');
  const [type, setType] = useState<AiModelType>(model?.type ?? 'chat');
  const [contextWindowTokens, setContextWindowTokens] = useState<number | null>(
    model?.contextWindowTokens ?? null,
  );
  const [capabilities, setCapabilities] = useState<string[]>(model?.capabilities ?? []);
  const [reasoningEffort, setReasoningEffort] = useState<
    AiModelReasoningEffortSettings | undefined
  >(model?.settings?.reasoningEffort);
  const [templateId, setTemplateId] = useState<string | undefined>(
    model === undefined
      ? undefined
      : (matchTemplate(model.type, model.parameters)?.id ??
          (isGenerationType(model.type) ? defaultTemplate(model.type)?.id : undefined)),
  );
  const [open, setOpen] = useState(model?.open ?? false);
  const [saving, setSaving] = useState(false);

  const generation = isGenerationType(type);
  const templates = pickTemplates(type);
  // A type with templates always has a value in the select: a generation row
  // without one would save a model the image page cannot render.
  const selectedTemplateId = templateId ?? templates[0]?.id;
  const duplicate = !isEdit && existingIds.includes(id.trim());
  const invalid = !id.trim() || !name.trim() || duplicate;

  /**
   * Switching type drops the fields owned by the old one, so a chat row turned
   * image row does not carry abilities the image page never reads — and a
   * generation row turned chat row does not carry a schema the chat card
   * ignores. The new type's default template fills the gap.
   */
  const changeType = (next: AiModelType) => {
    const current = templates.find((item) => item.id === selectedTemplateId);
    const stripped = stripTypeSpecificFields(
      {
        capabilities: capabilities as CompanyModelCapability[],
        contextWindowTokens: contextWindowTokens ?? undefined,
        id: id.trim(),
        name: name.trim(),
        open,
        source: model?.source ?? 'manual',
        type,
        ...(reasoningEffort ? { settings: { reasoningEffort } } : {}),
        ...(current ? { parameters: current.parameters } : {}),
      },
      next,
    );

    setType(next);
    setCapabilities(stripped.capabilities ?? []);
    setContextWindowTokens(stripped.contextWindowTokens ?? null);
    setReasoningEffort(stripped.settings?.reasoningEffort);
    setTemplateId(
      isGenerationType(next)
        ? (matchTemplate(next, stripped.parameters)?.id ?? defaultTemplate(next)?.id)
        : undefined,
    );
  };

  const save = async () => {
    if (invalid) {
      if (duplicate) toast.error(t('modelService.edit.duplicateId'));
      return;
    }

    const template = generation
      ? templates.find((item) => item.id === selectedTemplateId)
      : undefined;

    setSaving(true);
    const next: CompanyModel = {
      ...(capabilities.length ? { capabilities: capabilities as CompanyModelCapability[] } : {}),
      ...(contextWindowTokens && contextWindowTokens > 0 ? { contextWindowTokens } : {}),
      id: id.trim(),
      name: name.trim(),
      open,
      // The admin has reviewed the row: the pending marker is cleared.
      ...(model?.removedAt ? { removedAt: model.removedAt } : {}),
      // Effort is a chat-card setting. Clearing every level is "not declared",
      // so it must not leave an empty `settings` object in the catalog.
      ...(type === 'chat' && reasoningEffort ? { settings: { reasoningEffort } } : {}),
      // Generation pages read this schema; the template only picked which one.
      ...(template ? { parameters: template.parameters } : {}),
      source: model?.source ?? 'manual',
      type,
    };

    try {
      if (await onSave(next)) close();
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!model || !onRemove) return;

    confirmModal({
      okText: t('modelService.edit.removeConfirm'),
      title: t('modelService.edit.removeTitle'),
      content: t('modelService.edit.removeContent', { name: model.name }),
      cancelText: t('modelService.action.close'),
      onOk: () => {
        onRemove(model);
        close();
      },
    });
  };

  return (
    <>
      <Flexbox gap={16} paddingBlock={8}>
        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('modelService.edit.id')}
          </Text>
          <Input
            disabled={isEdit}
            placeholder={t('modelService.edit.idPlaceholder')}
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
          {duplicate && (
            <Text fontSize={12} type={'danger'}>
              {t('modelService.edit.duplicateId')}
            </Text>
          )}
        </Flexbox>

        <Flexbox gap={6}>
          <Text fontSize={13} weight={500}>
            {t('modelService.edit.name')}
          </Text>
          <Input
            placeholder={t('modelService.edit.namePlaceholder')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Flexbox>

        <Flexbox horizontal gap={12}>
          <Flexbox flex={1} gap={6}>
            <Text fontSize={13} weight={500}>
              {t('modelService.edit.type')}
            </Text>
            <Select
              value={type}
              options={MODEL_TYPES.map((item) => ({
                label: t(modelTypeLabelKey(item)),
                value: item,
              }))}
              onChange={(value) => changeType(value as AiModelType)}
            />
          </Flexbox>
          {generation ? (
            <Flexbox flex={1} gap={6}>
              <Text fontSize={13} weight={500}>
                {t('modelService.edit.template')}
              </Text>
              <Select
                value={selectedTemplateId}
                options={templates.map((item) => ({
                  label: t(item.labelKey),
                  value: item.id,
                }))}
                onChange={(value) => setTemplateId(value as string)}
              />
            </Flexbox>
          ) : (
            <Flexbox flex={1} gap={6}>
              <Text fontSize={13} weight={500}>
                {t('modelService.edit.context')}
              </Text>
              <InputNumber
                controls={false}
                min={0}
                placeholder={t('modelService.edit.contextPlaceholder')}
                style={{ width: '100%' }}
                value={contextWindowTokens}
                onChange={(value) => setContextWindowTokens(value)}
              />
            </Flexbox>
          )}
        </Flexbox>

        {generation ? (
          <Text fontSize={12} type={'secondary'}>
            {t('modelService.edit.templateDesc')}
          </Text>
        ) : (
          <Flexbox gap={6}>
            <Text fontSize={13} weight={500}>
              {t('modelService.edit.capabilities')}
            </Text>
            <CheckboxGroup
              horizontal
              gap={16}
              value={capabilities}
              options={COMPANY_MODEL_CAPABILITIES.map((capability) => ({
                label: t(capabilityLabelKey(capability)),
                value: capability,
              }))}
              onChange={setCapabilities}
            />
          </Flexbox>
        )}

        {type === 'chat' && (
          <Flexbox aria-labelledby={reasoningEffortLabelId} gap={6} role={'group'}>
            <Text fontSize={13} id={reasoningEffortLabelId} weight={500}>
              {t('modelService.edit.reasoningEffort')}
            </Text>
            <Text fontSize={12} type={'secondary'}>
              {t('modelService.edit.reasoningEffortDesc')}
            </Text>
            <ReasoningEffortSettingsField value={reasoningEffort} onChange={setReasoningEffort} />
          </Flexbox>
        )}

        <Flexbox horizontal align={'center'} gap={12} justify={'space-between'}>
          <Flexbox gap={2}>
            <Text fontSize={13} weight={500}>
              {t('modelService.edit.open')}
            </Text>
            <Text fontSize={12} type={'secondary'}>
              {t('modelService.edit.openDesc')}
            </Text>
          </Flexbox>
          <Switch checked={open} onChange={setOpen} />
        </Flexbox>
      </Flexbox>

      <ModalFooter>
        {isEdit && onRemove && (
          <Button danger type={'text'} onClick={remove}>
            {t('modelService.edit.remove')}
          </Button>
        )}
        <Button type={'fill'} onClick={close}>
          {t('modelService.action.close')}
        </Button>
        <Button
          disabled={invalid}
          loading={saving}
          type={'primary'}
          onClick={() => {
            void save();
          }}
        >
          {t('modelService.edit.save')}
        </Button>
      </ModalFooter>
    </>
  );
};

interface OpenModelFormOptions extends ModelFormOptions {
  title: ReactNode;
}

export const openModelFormModal = ({ title, ...options }: OpenModelFormOptions) =>
  createModal({
    content: <ModelForm {...options} />,
    footer: null,
    title,
    width: 520,
  });
