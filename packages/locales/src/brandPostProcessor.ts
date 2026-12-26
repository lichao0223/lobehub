// Imported via @lobechat/const (already a dependency) rather than
// @lobechat/business-const, which this package does not depend on.
import { BRANDING_NAME, DEFAULT_INBOX_TITLE, LOBE_CHAT_CLOUD } from '@lobechat/const';
import type { i18n as I18n, InitOptions, PostProcessorModule } from 'i18next';

import { createBrandStringRewriter } from './brandLiterals';

/**
 * Several hundred copy strings name the product or the default assistant inline
 * (`'Ask Lobe AI'`, `'Sign in to LobeHub'`, …) instead of interpolating a brand
 * variable, across ~18 locales. Rewriting the JSON per deployment would touch a
 * thousand tracked files and conflict on every upgrade, so white-label
 * deployments patch the strings as they are translated instead. The literal
 * table and its ordering rules live in brandLiterals.ts, shared with the build
 * scripts that rewrite static shell copy.
 */
const brandStrings = createBrandStringRewriter({
  brandingName: BRANDING_NAME,
  cloudName: LOBE_CHAT_CLOUD,
  inboxTitle: DEFAULT_INBOX_TITLE,
});

export const isBrandPostProcessorEnabled = brandStrings.enabled;

export const BRAND_POST_PROCESSOR = 'brandStrings';

/** Apply the brand rewrites to one translated string. */
export const applyBrandStrings = brandStrings.apply;

/**
 * Rewrite hardcoded brand strings in translated copy so white-label
 * deployments never surface the upstream product's names. A no-op (and never
 * registered) under default branding.
 */
export const brandPostProcessor: PostProcessorModule = {
  name: BRAND_POST_PROCESSOR,
  process: (value) => (typeof value === 'string' ? applyBrandStrings(value) : value),
  type: 'postProcessor',
};

/** Init options that turn the processor on; empty under default branding. */
export const brandPostProcessOptions: Pick<InitOptions, 'postProcess'> = isBrandPostProcessorEnabled
  ? { postProcess: [BRAND_POST_PROCESSOR] }
  : {};

/**
 * Register the processor on an i18next instance (no-op under default branding).
 * Pair with `brandPostProcessOptions` in `init()`, otherwise i18next never runs it.
 */
export const withBrandPostProcessor = <T extends I18n>(instance: T): T =>
  isBrandPostProcessorEnabled ? (instance.use(brandPostProcessor) as T) : instance;
