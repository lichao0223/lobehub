// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { BRANDING_NAME } from '@lobechat/business-const/branding';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');

// Static loading screens are plain HTML, so no runtime branding can reach them:
// the wordmark is hand-written. Guard it, because an upstream merge that
// restores the LobeHub glyph (an inline `<svg>`) or title flashes the upstream
// brand before the app boots.
const STATIC_LOADING_PAGES = [
  { brandAttribute: 'id="loading-brand"', file: 'index.html' },
  { brandAttribute: 'id="loading-brand"', file: 'apps/desktop/index.html' },
  { brandAttribute: 'id="loading-brand"', file: 'apps/desktop/popup.html' },
  { brandAttribute: 'class="lobe-brand-loading"', file: 'apps/desktop/resources/splash.html' },
  { brandAttribute: 'class="brand"', file: 'apps/desktop/shell/update/index.html' },
];

describe('static loading screen wordmark', () => {
  it.each(STATIC_LOADING_PAGES)(
    '$file shows the configured brand name, not the LobeHub glyph',
    ({ brandAttribute, file }) => {
      const html = readFileSync(path.join(root, file), 'utf8');
      const block =
        html.match(new RegExp(`<div[^>]*${brandAttribute}[^>]*>([\\S\\s]*?)</div>`))?.[1] ?? '';

      expect(block).toContain(BRANDING_NAME);
      expect(block).not.toContain('<svg');
      expect(block).not.toContain('LobeHub');
    },
  );

  it.each(STATIC_LOADING_PAGES)('%s carries no LobeHub title or glyph anywhere', ({ file }) => {
    const html = readFileSync(path.join(root, file), 'utf8');

    expect(html).not.toContain('LobeHub');
    expect(html).not.toContain('viewBox="0 0 940 320"');
  });
});
