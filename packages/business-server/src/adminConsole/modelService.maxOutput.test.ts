// @vitest-environment node
import type { CompanyModel } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { validateCompanyModels } from './modelService';

/**
 * `maxOutput` is the model card's declared output window. The server runtime's
 * step output cap reads it from the card facts, so the console must keep a
 * valid value on the stored model and reject a bad one instead of dropping it.
 */

const chatModel: CompanyModel = {
  id: 'deepseek-flash-latest',
  name: 'DeepSeek Flash',
  open: true,
  source: 'manual',
  type: 'chat',
};

describe('validateCompanyModels maxOutput', () => {
  it('keeps a declared maxOutput', () => {
    const [saved] = validateCompanyModels([{ ...chatModel, maxOutput: 393_216 }]);

    expect(saved.maxOutput).toBe(393_216);
  });

  it('leaves maxOutput absent when the catalog does not declare it', () => {
    expect(validateCompanyModels([chatModel])[0]).not.toHaveProperty('maxOutput');
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects an invalid maxOutput (%s)', (maxOutput) => {
    expect(() => validateCompanyModels([{ ...chatModel, maxOutput }])).toThrow('INVALID_MODEL');
  });

  it('rejects a non-number maxOutput', () => {
    expect(() =>
      validateCompanyModels([{ ...chatModel, maxOutput: '393216' as unknown as number }]),
    ).toThrow('INVALID_MODEL');
  });

  it('drops maxOutput on a generation row, which reads chat controls from nowhere', () => {
    const image = validateCompanyModels([
      {
        id: 'Qwen-Image-2.1',
        maxOutput: 393_216,
        name: 'Qwen Image',
        open: true,
        parameters: { prompt: { default: '' } },
        source: 'manual',
        type: 'image',
      },
    ])[0];

    expect(image).not.toHaveProperty('maxOutput');
  });
});
