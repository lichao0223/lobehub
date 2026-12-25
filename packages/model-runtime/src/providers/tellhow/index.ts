import { ModelProvider } from 'model-bank';

import type { OpenAICompatibleFactoryOptions } from '../../core/openaiCompatible';
import { createOpenAICompatibleRuntime } from '../../core/openaiCompatible';
import { resolveToolResultAnchoring } from '../../core/toolResultAnchoring';
import { buildDeepSeekOpenAIPayload } from '../deepseek/chatPayload';
import { isDeepSeekFamily } from '../deepseek/modelId';
import { params as openaiParams } from '../openai';

const openaiHandlePayload = openaiParams.chatCompletion.handlePayload;

/**
 * DeepSeek models reached through a relay are not on api.deepseek.com, so the
 * host rule cannot match them. A DeepSeek-family model (the card's `family` is
 * 'deepseek') opts anchoring in by default; DEEPSEEK_TOOL_ANCHORING still wins
 * in both directions, and a channel's own `toolResultAnchoring` option is
 * applied before this callback is consulted.
 */
type AnchorToolsInToolResults = NonNullable<
  NonNullable<OpenAICompatibleFactoryOptions['chatCompletion']>['anchorToolsInToolResults']
>;

const anchorTellhowToolsInToolResults: AnchorToolsInToolResults = ({ baseURL, family }) =>
  isDeepSeekFamily(family)
    ? // No baseURL: anchors by default on the company gateway; DEEPSEEK_TOOL_ANCHORING still wins.
      resolveToolResultAnchoring({
        officialHosts: [],
        override: process.env.DEEPSEEK_TOOL_ANCHORING,
      })
    : resolveToolResultAnchoring({
        baseURL,
        officialHosts: ['api.deepseek.com'],
        override: process.env.DEEPSEEK_TOOL_ANCHORING,
      });

/**
 * Tellhow runs the same OpenAI-compatible pipeline as `LobeOpenAI`. Only the
 * model card's `family` switches a request onto the DeepSeek payload builder
 * (thinking/reasoning passback and forced tool_choice fallback); every other
 * model keeps the generic OpenAI-compatible behavior.
 */
export const params = {
  ...openaiParams,
  chatCompletion: {
    ...openaiParams.chatCompletion,
    anchorToolsInToolResults: anchorTellhowToolsInToolResults,
    handlePayload: (payload) =>
      isDeepSeekFamily(payload.family)
        ? buildDeepSeekOpenAIPayload(payload)
        : openaiHandlePayload(payload),
  },
  provider: ModelProvider.Tellhow,
} satisfies OpenAICompatibleFactoryOptions;

export const LobeTellhowAI = createOpenAICompatibleRuntime(params);
