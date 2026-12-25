import type { CompanyModel } from '@lobechat/types';
import equal from 'fast-deep-equal';
import type { AiModelType, ModelParamsSchema } from 'model-bank';
import { gptImage1Schema, nanoBananaParameters } from 'model-bank/imageParameters';

/**
 * Generation models take their controls from a parameter schema, and the admin
 * cannot hand-write one, so the console offers templates. The schema itself is
 * what gets stored — a template id would be a second source of truth the
 * generation pages would then have to resolve.
 */
export interface ParameterTemplate {
  /** Stable id; only the picker uses it, it is never persisted. */
  id: string;
  labelKey: TemplateLabelKey;
  parameters: ModelParamsSchema;
}

/** Literal keys, so `t()` keeps its key checking. */
export type TemplateLabelKey =
  | 'modelService.template.nanoBanana'
  | 'modelService.template.openaiImage'
  | 'modelService.template.promptOnly';

/** Shown when a stored schema came from no template the console offers. */
export const CUSTOM_TEMPLATE_LABEL_KEY = 'modelService.template.custom';

const PROMPT_ONLY: ModelParamsSchema = { prompt: { default: '' } };

const promptOnly: ParameterTemplate = {
  id: 'prompt-only',
  labelKey: 'modelService.template.promptOnly',
  parameters: PROMPT_ONLY,
};

/**
 * Video and music have no curated template yet: inventing one would offer
 * controls their gateway may reject. Prompt-only is the honest floor until a
 * real model needs more.
 */
const TEMPLATES: Partial<Record<AiModelType, ParameterTemplate[]>> = {
  image: [
    {
      id: 'openai-image',
      labelKey: 'modelService.template.openaiImage',
      parameters: gptImage1Schema,
    },
    {
      id: 'nano-banana',
      labelKey: 'modelService.template.nanoBanana',
      parameters: nanoBananaParameters,
    },
    promptOnly,
  ],
  text2music: [promptOnly],
  video: [promptOnly],
};

/** Whether this type reads its controls from a parameter schema. */
export const isGenerationType = (type: AiModelType) => type in TEMPLATES;

export const pickTemplates = (type: AiModelType): ParameterTemplate[] => TEMPLATES[type] ?? [];

/** First template of a type, used when a generation row has none stored yet. */
export const defaultTemplate = (type: AiModelType): ParameterTemplate | undefined =>
  pickTemplates(type)[0];

/** The template a picker value points at; falls back to the type's default. */
export const resolveTemplate = (type: AiModelType, id?: string): ParameterTemplate | undefined =>
  pickTemplates(type).find((template) => template.id === id) ?? defaultTemplate(type);

/**
 * Which template a stored schema came from, if any. Matched by value because
 * the schema — not the template id — is what the catalog holds.
 */
export const matchTemplate = (
  type: AiModelType,
  parameters?: CompanyModel['parameters'],
): ParameterTemplate | undefined =>
  parameters === undefined
    ? undefined
    : pickTemplates(type).find((template) => equal(template.parameters, parameters));

/**
 * Drop the fields that belong to the type being switched away from. Carrying a
 * chat model's abilities onto an image row is what produced a config that saved
 * fine and then showed no controls in the generation pages — and a leftover
 * image schema on a chat row is just as dead.
 */
export const stripTypeSpecificFields = (model: CompanyModel, type: AiModelType): CompanyModel => {
  const { capabilities, contextWindowTokens, family, parameters, settings, ...rest } = model;

  if (isGenerationType(type)) {
    // A schema the row already carries stays: only a real type switch resets it.
    if (model.type === type && parameters) return { ...rest, parameters, type };

    const template = matchTemplate(type, parameters) ?? defaultTemplate(type);
    return { ...rest, ...(template ? { parameters: template.parameters } : {}), type };
  }

  return {
    ...rest,
    ...(capabilities?.length ? { capabilities } : {}),
    ...(contextWindowTokens ? { contextWindowTokens } : {}),
    ...(family ? { family } : {}),
    ...(settings ? { settings } : {}),
    type,
  };
};
