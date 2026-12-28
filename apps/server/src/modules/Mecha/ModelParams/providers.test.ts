// @vitest-environment node
import type { LobeDefaultAiModelListItem } from 'model-bank';
import { describe, expect, it, vi } from 'vitest';

import { createServerModelParamsProviders, toUserModelRowFacts } from './providers';

vi.mock('@/database/models/aiModel', () => ({ AiModelModel: class {} }));
vi.mock('@/database/models/topic', () => ({ TopicModel: class {} }));

describe('createServerModelParamsProviders', () => {
  it('keeps the output and context windows on the cards so a run can freeze it', () => {
    const providers = createServerModelParamsProviders({
      builtinModels: [
        {
          abilities: {},
          contextWindowTokens: 1_000_000,
          enabled: true,
          id: 'claude-opus-5-5',
          maxOutput: 128_000,
          providerId: 'anthropic',
          source: 'builtin',
          type: 'chat',
        },
        {
          abilities: {},
          enabled: true,
          id: 'text-embedding-3-small',
          providerId: 'openai',
          source: 'builtin',
          type: 'embedding',
        },
      ] as unknown as LobeDefaultAiModelListItem[],
    });

    expect(providers.listModelCards()).toEqual([
      expect.objectContaining({
        contextWindowTokens: 1_000_000,
        id: 'claude-opus-5-5',
        maxOutput: 128_000,
      }),
      expect.objectContaining({ id: 'text-embedding-3-small', maxOutput: undefined }),
    ]);
  });

  it('carries the card family onto the facts so the rules can match by family', () => {
    const providers = createServerModelParamsProviders({
      builtinModels: [
        {
          abilities: {},
          enabled: true,
          family: 'deepseek',
          id: 'deepseek-flash-latest',
          providerId: 'tellhow',
          source: 'builtin',
          type: 'chat',
        },
      ] as unknown as LobeDefaultAiModelListItem[],
    });

    expect(providers.listModelCards()[0].family).toBe('deepseek');
  });
});

describe('toUserModelRowFacts', () => {
  it("keeps the window the user set, which a custom model's card cannot supply", () => {
    expect(toUserModelRowFacts({ contextWindowTokens: 200_000 }).contextWindowTokens).toBe(200_000);
  });
});
