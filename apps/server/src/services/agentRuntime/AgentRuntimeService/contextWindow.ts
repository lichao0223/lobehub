import type { AgentState } from '@lobechat/agent-runtime';
import { getModelPropertyWithFallback } from '@lobechat/model-runtime';

import type { loadServerModelsWithCompanyCatalog } from '@/business/server/companyProvider';

/**
 * The run's context window: the one the user set on their own model row (custom
 * models exist only there), then the model card's. Undefined when neither names
 * one, which leaves the default to the token counter.
 */
export const resolveContextWindowTokens = async (
  config: AgentState['modelRuntimeConfig'],
  // The bundled bank has no entry for administrator-managed catalogs (e.g. the
  // `tellhow` company provider), so a model pinned from one resolved to the
  // 128K default and compressed at 64K instead of half its real window. Pass
  // the merged catalog so the compression budget reads the configured window.
  models?: Awaited<ReturnType<typeof loadServerModelsWithCompanyCatalog>>,
): Promise<number | undefined> => {
  if (!config?.model || !config.provider) return undefined;

  const facts = config.modelFacts;
  if (facts?.model === config.model && facts.provider === config.provider) {
    const userWindow = facts.userModelRow?.contextWindowTokens;
    if (userWindow && userWindow > 0) return userWindow;
  }

  return getModelPropertyWithFallback<number | undefined>(
    config.model,
    'contextWindowTokens',
    config.provider,
    models,
  );
};
