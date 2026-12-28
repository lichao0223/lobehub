import { type ExtendParamsType } from 'model-bank';

// Shared by the personal custom-model dialog (with preview popovers) and the
// admin console's model-service form (a plain multi-select). Kept in a
// dependency-free module so the console does not load the preview controls'
// ModelSwitchPanel / chat-store imports just for the key list.
export type ExtendParamsOption = {
  hintKey: string;
  key: ExtendParamsType;
};

export const EXTEND_PARAMS_OPTIONS: ExtendParamsOption[] = [
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.disableContextCaching.hint',
    key: 'disableContextCaching',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.enableReasoning.hint',
    key: 'enableReasoning',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.enableAdaptiveThinking.hint',
    key: 'enableAdaptiveThinking',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.reasoningBudgetToken.hint',
    key: 'reasoningBudgetToken',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.reasoningBudgetToken32k.hint',
    key: 'reasoningBudgetToken32k',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.reasoningBudgetToken80k.hint',
    key: 'reasoningBudgetToken80k',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.reasoningMode.hint',
    key: 'reasoningMode',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.textVerbosity.hint',
    key: 'textVerbosity',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.thinking.hint',
    key: 'thinking',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.thinkingBudget.hint',
    key: 'thinkingBudget',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.urlContext.hint',
    key: 'urlContext',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.imageAspectRatio.hint',
    key: 'imageAspectRatio',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.imageAspectRatio2.hint',
    key: 'imageAspectRatio2',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.imageResolution.hint',
    key: 'imageResolution',
  },
  {
    hintKey: 'providerModels.item.modelConfig.extendParams.options.imageResolution2.hint',
    key: 'imageResolution2',
  },
];

// Map variant keys to their base i18n title key (synced with ControlsForm.tsx)
// This allows reusing existing i18n translations instead of adding new ones
export const TITLE_KEY_ALIASES: Partial<Record<ExtendParamsType, ExtendParamsType>> = {
  imageAspectRatio2: 'imageAspectRatio',
  imageResolution2: 'imageResolution',
  reasoningBudgetToken32k: 'reasoningBudgetToken',
  reasoningBudgetToken80k: 'reasoningBudgetToken',
};
