import { createInstance } from 'i18next';
import { describe, expect, it } from 'vitest';

import enUS from '../../../../locales/en-US/editor.json';
import zhCN from '../../../../locales/zh-CN/editor.json';
import editor from './editor';

/**
 * The block menu (Select / Copy / Delete block) is rendered by
 * `@lobehub/editor`, which resolves every label through its own `t()`, reading
 * the i18next bundle we inject with `EditorProvider config.locale`. A key that
 * is missing from the bundle silently falls back to the package's built-in
 * English copy, so these assertions guard the labels the block menu actually
 * renders in each language bundle.
 */
describe('editor block menu labels', () => {
  it.each([
    ['default', editor, ['Select', 'Copy', 'Delete block']],
    ['en-US', enUS, ['Select', 'Copy', 'Delete block']],
    ['zh-CN', zhCN, ['选择', '复制', '删除区块']],
  ] as const)('%s provides every block menu label', async (language, resources, expected) => {
    const i18n = createInstance();
    await i18n.init({ lng: language, resources: { [language]: { editor: resources } } });

    const bundle = i18n.getResourceBundle(language, 'editor');
    const labels = ['block.select', 'block.copy', 'block.delete'].map((key) => bundle[key]);

    expect(labels).toEqual(expected);
  });
});
