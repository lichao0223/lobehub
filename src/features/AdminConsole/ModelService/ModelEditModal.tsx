'use client';

import type { CompanyModel, CompanyModelCapability } from '@lobechat/types';
import {
  AutoComplete,
  Button,
  Checkbox,
  confirmModal,
  createModal,
  Input,
  ModalFooter,
  Select,
  Switch,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { Form, useForm } from '@lobehub/ui/form';
import type {
  AiModelReasoningEffortSettings,
  AiModelType,
  ExtendParamsType,
} from 'model-bank';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import MaxTokenSlider from '@/components/MaxTokenSlider';
import ReasoningEffortSettingsField from '@/components/ReasoningEffortSettingsField';
import ExtendParamsSelect from '@/features/Settings/provider/features/ModelList/CreateNewModelModal/ExtendParamsSelect';

import { KNOWN_MODEL_FAMILIES } from './modelFamilies';
import {
  defaultTemplate,
  isGenerationType,
  matchTemplate,
  pickTemplates,
  stripTypeSpecificFields,
} from './parameterTemplates';
import { MODEL_TYPES, modelTypeLabelKey } from './utils';

// ponytail: static list from model-bank (genModelFamilies.ts); open slug, free typing stays allowed
const FAMILY_OPTIONS = KNOWN_MODEL_FAMILIES.map((family) => ({ label: family, value: family }));

interface ModelFormOptions {
  /** Ids already in the catalog, used to reject a duplicate manual add. */
  existingIds: string[];
  /** `undefined` opens the dialog in add mode. */
  model?: CompanyModel;
  onRemove?: (model: CompanyModel) => void;
  /** Resolves true when the write landed, so the dialog can close. */
  onSave: (model: CompanyModel) => Promise<boolean>;
}

export const ModelForm = ({ model, existingIds, onSave, onRemove }: ModelFormOptions) => {
  const { t } = useTranslation(['adminConsole', 'modelProvider']);
  const { close } = useModalContext();
  const isEdit = Boolean(model);
  const familyId = useId();

  const [name, setName] = useState(model?.name ?? '');
  const [id, setId] = useState(model?.id ?? '');
  const [type, setType] = useState<AiModelType>(model?.type ?? 'chat');
  const [contextWindowTokens, setContextWindowTokens] = useState<number | undefined>(
    model?.contextWindowTokens,
  );
  const [capabilities, setCapabilities] = useState<CompanyModelCapability[]>(
    model?.capabilities ?? [],
  );
  const [reasoningEffort, setReasoningEffort] = useState<
    AiModelReasoningEffortSettings | undefined
  >(model?.settings?.reasoningEffort);
  const [family, setFamily] = useState(model?.family ?? '');
  const [extendParams, setExtendParams] = useState<ExtendParamsType[] | undefined>(
    model?.settings?.extendParams,
  );
  const [templateId, setTemplateId] = useState<string | undefined>(
    model === undefined
      ? undefined
      : (matchTemplate(model.type, model.parameters)?.id ??
          (isGenerationType(model.type) ? defaultTemplate(model.type)?.id : undefined)),
  );
  const [open, setOpen] = useState(model?.open ?? false);
  const [saving, setSaving] = useState(false);

  /**
   * The console's draft state stays the source of truth here (a type switch
   * rewrites several fields at once), so this instance only gives `Form.Field`
   * its label / control / description rhythm — the same one the personal
   * custom-model dialog uses.
   */
  const form = useForm();

  const generation = isGenerationType(type);
  const templates = pickTemplates(type);
  // A type with templates always has a value in the select: a generation row
  // without one would save a model the image page cannot render.
  const selectedTemplateId = templateId ?? templates[0]?.id;
  const duplicate = !isEdit && existingIds.includes(id.trim());
  const invalid = !id.trim() || !name.trim() || duplicate;

  /**
   * `settings` only carries chat controls (effort + the extend-param default),
   * and clearing every one of them is "not declared": it must not leave an
   * empty `settings` object in the catalog.
   */
  const buildSettings = (forType: AiModelType) => {
    if (forType !== 'chat') return undefined;
    const settings = {
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(extendParams?.length ? { extendParams } : {}),
    };
    return Object.keys(settings).length > 0 ? settings : undefined;
  };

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
        capabilities,
        contextWindowTokens,
        id: id.trim(),
        name: name.trim(),
        open,
        source: model?.source ?? 'manual',
        type,
        ...(buildSettings(type) ? { settings: buildSettings(type) } : {}),
        ...(type === 'chat' && family.trim() ? { family: family.trim() } : {}),
        ...(current ? { parameters: current.parameters } : {}),
      },
      next,
    );

    setType(next);
    setCapabilities(stripped.capabilities ?? []);
    setContextWindowTokens(stripped.contextWindowTokens);
    setReasoningEffort(stripped.settings?.reasoningEffort);
    // Family is a chat-row tag: a switch away from chat drops it, and a row
    // turned back into chat starts blank instead of reviving the old tag.
    setFamily(next === 'chat' ? (stripped.family ?? '') : '');
    setExtendParams(stripped.settings?.extendParams);
    setTemplateId(
      isGenerationType(next)
        ? (matchTemplate(next, stripped.parameters)?.id ?? defaultTemplate(next)?.id)
        : undefined,
    );
  };

  const toggleCapability = (capability: CompanyModelCapability, checked: boolean) =>
    setCapabilities((prev) =>
      checked ? [...prev, capability] : prev.filter((item) => item !== capability),
    );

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
      ...(capabilities.length ? { capabilities } : {}),
      ...(contextWindowTokens && contextWindowTokens > 0 ? { contextWindowTokens } : {}),
      id: id.trim(),
      name: name.trim(),
      open,
      // The admin has reviewed the row: the pending marker is cleared.
      ...(model?.removedAt ? { removedAt: model.removedAt } : {}),
      // No dedicated input yet; carry the stored value so editing another
      // field does not silently drop the model card's output window.
      ...(model?.maxOutput ? { maxOutput: model.maxOutput } : {}),
      // Effort and the extend-param default are chat-card settings; an empty
      // selection means "not declared" and must not leave an empty `settings`
      // object in the catalog.
      ...(buildSettings(type) ? { settings: buildSettings(type) } : {}),
      // Family is a chat-row metadata tag; blank means "not declared".
      ...(type === 'chat' && family.trim() ? { family: family.trim() } : {}),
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

  // An edited row cannot change its id, so the note explains that instead of
  // repeating the duplicate warning.
  const idNote = duplicate
    ? t('modelService.edit.duplicateId')
    : isEdit
      ? t('providerModels.item.modelConfig.id.extra', { ns: 'modelProvider' })
      : undefined;

  return (
    <>
      <Form form={form} layout={'vertical'} style={{ marginTop: 16 }}>
        <Form.Field required extra={idNote} label={t('modelService.edit.id')}>
          <Input
            disabled={isEdit}
            placeholder={t('modelService.edit.idPlaceholder')}
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
        </Form.Field>

        <Form.Field label={t('modelService.edit.name')}>
          <Input
            placeholder={t('modelService.edit.namePlaceholder')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Field>

        <Form.Field label={t('modelService.edit.type')}>
          <Select
            value={type}
            options={MODEL_TYPES.map((item) => ({
              label: t(modelTypeLabelKey(item)),
              value: item,
            }))}
            onChange={(value) => changeType(value as AiModelType)}
          />
        </Form.Field>

        {generation ? (
          <Form.Field
            extra={t('modelService.edit.templateDesc')}
            label={t('modelService.edit.template')}
          >
            <Select
              value={selectedTemplateId}
              options={templates.map((item) => ({
                label: t(item.labelKey),
                value: item.id,
              }))}
              onChange={(value) => setTemplateId(value as string)}
            />
          </Form.Field>
        ) : (
          <Form.Field
            extra={t('providerModels.item.modelConfig.tokens.extra', { ns: 'modelProvider' })}
            label={t('providerModels.item.modelConfig.tokens.title', { ns: 'modelProvider' })}
          >
            <MaxTokenSlider value={contextWindowTokens} onChange={setContextWindowTokens} />
          </Form.Field>
        )}

        {type === 'chat' && (
          <>
            <Form.Field
              extra={t('modelService.edit.familyDesc')}
              label={t('modelService.edit.family')}
            >
              <AutoComplete
                aria-label={t('modelService.edit.family')}
                id={familyId}
                options={FAMILY_OPTIONS}
                placeholder={t('modelService.edit.familyPlaceholder')}
                value={family}
                onChange={(value) => setFamily(value as string)}
              />
            </Form.Field>

            {/* The shared block renders its own heading and note, so mount it bare. */}
            <Form.Field bare>
              <ReasoningEffortSettingsField value={reasoningEffort} onChange={setReasoningEffort} />
            </Form.Field>
          </>
        )}

        {type === 'chat' && (
          <Form.Field
            extra={t('providerModels.item.modelConfig.extendParams.extra', {
              ns: 'modelProvider',
            })}
            label={t('providerModels.item.modelConfig.extendParams.title', {
              ns: 'modelProvider',
            })}
          >
            <ExtendParamsSelect
              model={id}
              value={extendParams}
              onChange={(value) => setExtendParams(value.length > 0 ? value : undefined)}
            />
          </Form.Field>
        )}

        {!generation && (
          <>
            <Form.Field
              layout={'horizontal'}
              desc={t('providerModels.item.modelConfig.functionCall.extra', {
                ns: 'modelProvider',
              })}
              label={t('providerModels.item.modelConfig.functionCall.title', {
                ns: 'modelProvider',
              })}
            >
              <Checkbox
                checked={capabilities.includes('functionCall')}
                aria-label={t('providerModels.item.modelConfig.functionCall.title', {
                  ns: 'modelProvider',
                })}
                onChange={(checked) => toggleCapability('functionCall', checked)}
              />
            </Form.Field>

            <Form.Field
              desc={t('providerModels.item.modelConfig.vision.extra', { ns: 'modelProvider' })}
              label={t('providerModels.item.modelConfig.vision.title', { ns: 'modelProvider' })}
              layout={'horizontal'}
            >
              <Checkbox
                checked={capabilities.includes('vision')}
                aria-label={t('providerModels.item.modelConfig.vision.title', {
                  ns: 'modelProvider',
                })}
                onChange={(checked) => toggleCapability('vision', checked)}
              />
            </Form.Field>

            <Form.Field
              desc={t('providerModels.item.modelConfig.reasoning.extra', { ns: 'modelProvider' })}
              label={t('providerModels.item.modelConfig.reasoning.title', { ns: 'modelProvider' })}
              layout={'horizontal'}
            >
              <Checkbox
                checked={capabilities.includes('reasoning')}
                aria-label={t('providerModels.item.modelConfig.reasoning.title', {
                  ns: 'modelProvider',
                })}
                onChange={(checked) => toggleCapability('reasoning', checked)}
              />
            </Form.Field>
          </>
        )}

        <Form.Field
          desc={t('modelService.edit.openDesc')}
          label={t('modelService.edit.open')}
          layout={'horizontal'}
        >
          <Switch checked={open} onChange={(checked) => setOpen(checked)} />
        </Form.Field>
      </Form>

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
    width: 'min(90vw, 640px)',
  });
