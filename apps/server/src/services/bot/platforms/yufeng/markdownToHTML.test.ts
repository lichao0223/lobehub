import { describe, expect, it } from 'vitest';

import { markdownToYufengHTML, stripYufengHTML } from './markdownToHTML';

describe('markdownToYufengHTML', () => {
  it('converts the markdown subset yufeng renders (v6 markup:"html")', () => {
    const html = markdownToYufengHTML('# Title\n\n**bold** *ital* `code`');
    expect(html).toContain('<b>Title</b>');
    expect(html).toContain('<b>bold</b>');
    expect(html).toContain('<i>ital</i>');
    expect(html).toContain('<code>code</code>');
  });

  it('leaves plain text untouched', () => {
    expect(markdownToYufengHTML('just text')).toBe('just text');
  });
});

describe('stripYufengHTML (plain-text fallback)', () => {
  it('removes tags and keeps the text', () => {
    expect(stripYufengHTML('<b>bold</b> and <a href="https://x.test">link</a>')).toBe(
      'bold and link',
    );
    expect(stripYufengHTML('<code>x</code><br/>y')).toBe('xy');
  });

  it('does not strip plain-text comparison symbols', () => {
    expect(stripYufengHTML('a < b > c')).toBe('a < b > c');
    expect(stripYufengHTML('1 < 2 > 0')).toBe('1 < 2 > 0');
  });
});
