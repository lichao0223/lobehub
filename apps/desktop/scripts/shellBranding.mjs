import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BRANDING_INBOX_TITLE,
  BRANDING_NAME,
  LOBE_CHAT_CLOUD,
} from '@lobechat/business-const/branding';

import { createBrandStringRewriter } from '../../../packages/locales/src/brandLiterals.ts';

const applyBrandStrings = createBrandStringRewriter({
  brandingName: BRANDING_NAME,
  cloudName: LOBE_CHAT_CLOUD,
  inboxTitle: BRANDING_INBOX_TITLE,
}).apply;

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The shell boots before the core and has no i18next instance, so its copy is
 * materialized at build time: the update window's translated strings, and the
 * brand name the shell renders in native errors and window titles.
 *
 * The strings go through the same rewrite rule the runtime post-processor
 * applies, so a hand-edited `strings.json` cannot stick — regenerating from the
 * untouched locale sources puts the deployment's name back.
 *
 * Committed copies live in `shell/` so dev and unpackaged runs have them;
 * packaging overwrites both.
 */
export const writeShellBranding = async ({
  localesDir = path.join(here, '../../../locales'),
  shellDir = path.join(here, '../shell'),
} = {}) => {
  const updateStrings = {};
  for (const locale of ['en-US', 'zh-CN']) {
    const messages = JSON.parse(
      await fs.readFile(path.join(localesDir, locale, 'electron.json'), 'utf8'),
    );
    updateStrings[locale] = Object.fromEntries(
      Object.entries(messages)
        .filter(([key]) => key.startsWith('startupUpdate.'))
        .map(([key, value]) => [key.slice('startupUpdate.'.length), applyBrandStrings(value)]),
    );
  }
  await fs.writeFile(
    path.join(shellDir, 'update/strings.json'),
    JSON.stringify(updateStrings, null, 2) + '\n',
  );
  await fs.writeFile(
    path.join(shellDir, 'brand.json'),
    JSON.stringify({ name: BRANDING_NAME }, null, 2) + '\n',
  );

  return { brandName: BRANDING_NAME, updateStrings };
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await writeShellBranding();
}
