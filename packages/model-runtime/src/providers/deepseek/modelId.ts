/**
 * DeepSeek model-id predicates. Kept dependency-free so callers outside the
 * runtime (the shared `@lobechat/mecha` rules) can import them without
 * pulling the model bank in.
 *
 * `family` is the model card's family metadata (e.g. 'deepseek'). It lets a
 * model served through a non-DeepSeek provider (tellhow, aggregators) join the
 * DeepSeek rules even when its id carries no DeepSeek marker.
 */
export const isDeepSeekFamily = (family: string | null | undefined): boolean =>
  typeof family === 'string' && family.trim().toLowerCase() === 'deepseek';

const isDeepSeekV4ModelId = (model: string | undefined): boolean =>
  typeof model === 'string' &&
  (model.toLowerCase().includes('deepseek-v4') ||
    model.toLowerCase().split('/').at(-1) === 'deepseek-flash');

const isDeepSeekReasonerModelId = (model: string | undefined): boolean =>
  typeof model === 'string' && model.toLowerCase().includes('deepseek-reasoner');

export const isDeepSeekV4FamilyModel = (
  model: string | undefined,
  family?: string | null,
): boolean => isDeepSeekFamily(family) || isDeepSeekV4ModelId(model);

export const isDeepSeekFamilyModel = (model: string | undefined, family?: string | null): boolean =>
  isDeepSeekV4FamilyModel(model, family) || isDeepSeekReasonerModelId(model);

export const isDeepSeekThinkingEligibleModel = (
  model: string | undefined,
  family?: string | null,
): boolean => isDeepSeekFamilyModel(model, family);
