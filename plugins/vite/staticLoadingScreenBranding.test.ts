// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { BRANDING_NAME } from '@lobechat/business-const/branding';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');

const LOADING_BRAND_BLOCK = /<div id="loading-brand"[^>]*>([\S\s]*?)<\/div>/;

// The loading screen is static HTML, so no runtime branding can reach it. Guard
// the hand-edited wordmark: an upstream merge that restores the LobeHub glyph
// (an inline `<svg>`) flashes the upstream brand before the SPA boots.
describe('static loading screen wordmark', () => {
  it.each(['index.html', 'apps/desktop/index.html', 'apps/desktop/popup.html'])(
    '%s shows the configured brand name, not the LobeHub glyph',
    (file) => {
      const html = readFileSync(path.join(root, file), 'utf8');
      const block = html.match(LOADING_BRAND_BLOCK)?.[1] ?? '';

      expect(block).toContain(BRANDING_NAME);
      expect(block).not.toContain('<svg');
      expect(block).not.toContain('LobeHub');
    },
  );
});
