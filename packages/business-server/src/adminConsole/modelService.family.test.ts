// @vitest-environment node
import type { CompanyModel } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { validateCompanyModels } from './modelService';

/**
 * `family` is the administrator's tag for a model whose upstream id does not
 * carry its lineage (e.g. a DeepSeek-family model behind the Tellhow gateway):
 * the runtime and the model-parameter rules key DeepSeek-specific behaviour off
 * it, not off the model id.
 */

const chatModel: CompanyModel = {
  id: 'deepseek-flash-latest',
  name: 'DeepSeek Flash',
  open: true,
  source: 'manual',
  type: 'chat',
};

describe('validateCompanyModels family', () => {
  it('keeps a declared family, trimmed', () => {
    const [saved] = validateCompanyModels([{ ...chatModel, family: '  deepseek  ' }]);

    expect(saved.family).toBe('deepseek');
  });

  it('drops a blank family instead of storing it', () => {
    expect(validateCompanyModels([{ ...chatModel, family: '' }])[0]).not.toHaveProperty('family');
    expect(validateCompanyModels([{ ...chatModel, family: '   ' }])[0]).not.toHaveProperty(
      'family',
    );
  });

  it('rejects a family longer than 64 characters', () => {
    expect(() => validateCompanyModels([{ ...chatModel, family: 'x'.repeat(65) }])).toThrow(
      'INVALID_MODEL',
    );
  });

  it('accepts a 64-character family', () => {
    const family = 'x'.repeat(64);
    expect(validateCompanyModels([{ ...chatModel, family }])[0].family).toBe(family);
  });

  it('rejects a non-string family', () => {
    expect(() =>
      validateCompanyModels([{ ...chatModel, family: 42 as unknown as string }]),
    ).toThrow('INVALID_MODEL');
  });

  it('drops family on a generation row, which reads chat controls from nowhere', () => {
    const image = validateCompanyModels([
      {
        family: 'deepseek',
        id: 'Qwen-Image-2.1',
        name: 'Qwen Image',
        open: true,
        parameters: { prompt: { default: '' } },
        source: 'manual',
        type: 'image',
      },
    ])[0];

    expect(image).not.toHaveProperty('family');
  });
});
