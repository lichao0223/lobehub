import { afterEach, describe, expect, it, vi } from 'vitest';

import { commentMarkdownProps, rehypeCommentImageSrc } from './commentMarkdown';

const mockServerConfig = vi.hoisted(() => ({ fileLinkOrigin: undefined as string | undefined }));

vi.mock('@/store/serverConfig', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getServerConfigStoreState: () => ({ serverConfig: { ...mockServerConfig } }),
}));

const ORIGIN = () => window.location.origin;

const imgTree = (properties: Record<string, unknown>) => ({
  type: 'root',
  children: [{ type: 'element', tagName: 'img', properties, children: [] }],
});

const runOnImg = (src?: string) => {
  const tree = imgTree(src === undefined ? {} : { src });
  rehypeCommentImageSrc()(tree);
  return (tree as any).children[0].properties.src;
};

afterEach(() => {
  mockServerConfig.fileLinkOrigin = undefined;
});

describe('rehypeCommentImageSrc', () => {
  it('rewrites the relative Docs file route to the file proxy', () => {
    expect(runOnImg('/resource/file/file_1')).toBe('/f/file_1');
  });

  it('rewrites a same-origin absolute Docs file route to the file proxy', () => {
    expect(runOnImg(`${ORIGIN()}/resource/file/file_1`)).toBe('/f/file_1');
  });

  it('rewrites a Docs file route on a configured https origin with a port', () => {
    mockServerConfig.fileLinkOrigin = 'https://files.example.com:8443';
    expect(runOnImg('https://files.example.com:8443/resource/file/file_1')).toBe('/f/file_1');
  });

  it('keeps an existing /f/ src unchanged (idempotent)', () => {
    expect(runOnImg('/f/file_1')).toBe('/f/file_1');
    expect(runOnImg(`${ORIGIN()}/f/file_1`)).toBe('/f/file_1');
  });

  it('leaves an external image src untouched', () => {
    expect(runOnImg('https://example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('leaves unmatched and inline image srcs untouched', () => {
    expect(runOnImg('/upload/foo.png')).toBe('/upload/foo.png');
    expect(runOnImg('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(runOnImg('blob:http://localhost/abc')).toBe('blob:http://localhost/abc');
    expect(runOnImg('')).toBe('');
    expect(runOnImg()).toBeUndefined();
  });

  it('does not touch non-image nodes', () => {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'a',
          properties: { href: '/resource/file/file_1' },
          children: [{ type: 'text', value: '/resource/file/file_1' }],
        },
        {
          type: 'element',
          tagName: 'code',
          properties: { className: ['language-markdown'] },
          children: [{ type: 'text', value: '![](/resource/file/file_1)' }],
        },
      ],
    };

    rehypeCommentImageSrc()(tree);

    expect((tree as any).children[0].properties.href).toBe('/resource/file/file_1');
    expect((tree as any).children[1].children[0].value).toBe('![](/resource/file/file_1)');
  });

  it('is mounted on commentMarkdownProps', () => {
    expect(commentMarkdownProps.rehypePlugins).toContain(rehypeCommentImageSrc);
  });
});
