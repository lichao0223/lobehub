import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { writeShellBranding } from '../../scripts/shellBranding.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const shellDir = path.join(here, '..');
const desktopDir = path.join(shellDir, '..');
const repoRoot = path.join(desktopDir, '..', '..');
const require = createRequire(import.meta.url);
const { BRANDING_NAME } = require(path.join(repoRoot, 'packages/business/const/src/branding.ts'));

const shellFile = (file) => fs.readFileSync(path.join(shellDir, file), 'utf8');
const repoFile = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

// The upstream literals the shell must never render again, kept out of this
// file's source spelling so a grep of the shell directory only reports the
// identity defaults and the upstream log line.
const UPSTREAM_BRAND = ['Lobe', 'Hub'].join('');

// Console lines are diagnostics, not UI: update/index.js deliberately keeps its
// upstream log line (it names the binary, not the product).
const displayText = (source) =>
  source
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('console.'))
    .join('\n');

let tmp;

afterEach(() => {
  if (tmp) fs.rmSync(tmp, { force: true, recursive: true });
  tmp = undefined;
});

describe('desktop shell branding', () => {
  it('ships the brand name the shell renders', () => {
    expect(JSON.parse(shellFile('brand.json'))).toEqual({ name: BRANDING_NAME });
  });

  it.each(['main.js', 'rescue/index.js', 'update/index.js'])(
    '%s takes its display name from brand.json',
    (file) => {
      const source = shellFile(file);

      expect(source).toContain('brand.json');
      expect(displayText(source)).not.toContain(UPSTREAM_BRAND);
    },
  );

  it('generates update strings with the deployment brand', () => {
    const strings = JSON.parse(shellFile('update/strings.json'));

    for (const locale of ['en-US', 'zh-CN']) {
      expect(strings[locale].applying).toContain(BRANDING_NAME);
    }
  });

  it('rewrites applying from the locale sources, so a hand edit cannot stick', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-branding-'));
    const localesDir = path.join(tmp, 'locales');
    const generatedShellDir = path.join(tmp, 'shell');
    const copies = {
      'en-US': `Restarting ${UPSTREAM_BRAND}…`,
      'zh-CN': `正在重新打开 ${UPSTREAM_BRAND}…`,
    };
    for (const [locale, applying] of Object.entries(copies)) {
      fs.mkdirSync(path.join(localesDir, locale), { recursive: true });
      fs.mkdirSync(path.join(generatedShellDir, 'update'), { recursive: true });
      fs.writeFileSync(
        path.join(localesDir, locale, 'electron.json'),
        JSON.stringify({
          'startupUpdate.applying': applying,
          'startupUpdate.checking': 'Checking for updates…',
          'sync.mode.cloudSync': 'Cloud Sync',
        }),
      );
    }

    await writeShellBranding({ localesDir, shellDir: generatedShellDir });

    const strings = JSON.parse(
      fs.readFileSync(path.join(generatedShellDir, 'update/strings.json'), 'utf8'),
    );
    expect(strings['en-US'].applying).toBe(`Restarting ${BRANDING_NAME}…`);
    expect(strings['zh-CN'].applying).toBe(`正在重新打开 ${BRANDING_NAME}…`);
    expect(strings['en-US']).not.toHaveProperty('sync.mode.cloudSync');
    expect(JSON.parse(fs.readFileSync(path.join(generatedShellDir, 'brand.json'), 'utf8'))).toEqual(
      {
        name: BRANDING_NAME,
      },
    );
  });

  it('keeps the packaged identity on upstream so updates and user data still resolve', () => {
    const builder = repoFile('apps/desktop/electron-builder.mjs');

    expect(builder).toContain("process.env.DESKTOP_APP_ID || 'com.lobehub.lobehub-desktop'");
    expect(builder).toContain("process.env.DESKTOP_PRODUCT_NAME || 'LobeHub'");
    expect(builder).toContain("process.env.DESKTOP_EXECUTABLE_NAME || 'LobeHub'");
    expect(builder).toContain('await writeShellBranding(');
  });
});

describe('main-process user-facing brand', () => {
  it.each(['NotificationCtr.ts', 'NotificationCtr.mac.ts'])(
    '%s names the sender with the brand constant',
    (file) => {
      const source = repoFile(`apps/desktop/src/main/controllers/${file}`);

      expect(source).toContain("from '@lobechat/business-const/branding'");
      expect(source).toContain('${BRANDING_NAME} can now send you notifications.');
      expect(source).not.toContain(`${UPSTREAM_BRAND} can now send`);
    },
  );

  it('uses the brand constant in both heterogeneous CLI version errors', () => {
    const source = repoFile('apps/desktop/src/main/controllers/HeterogeneousAgentImpl.ts');

    expect(source.match(/required to use a \$\{BRANDING_NAME\} provider/g)).toHaveLength(2);
    expect(source).not.toContain(`to use a ${UPSTREAM_BRAND} provider`);
  });
});
