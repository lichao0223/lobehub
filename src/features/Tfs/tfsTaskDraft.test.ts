/**
 * @vitest-environment happy-dom
 */
import {
  CommonPlugin,
  FilePlugin,
  HRPlugin,
  type IEditor,
  ImagePlugin,
  Kernel,
  LinkPlugin,
  ListPlugin,
  LitexmlPlugin,
  MarkdownPlugin,
  moment,
} from '@lobehub/editor';
import { afterEach, describe, expect, it } from 'vitest';

import type { TfsScenarioPick } from './TfsScenarioModal';
import {
  appendTfsSectionToEditor,
  buildTfsSection,
  htmlToMarkdown,
  removeTfsBlocksFromEditor,
  tfsDraftChipLabel,
  tfsDraftTitle,
  toDraftAttachments,
  toMarkdownList,
} from './tfsTaskDraft';

const labels = { acceptance: '验收标准' };

const image = {
  content: '',
  fileId: 'file-1',
  mimeType: 'image/png',
  name: 'shot.png',
  url: 'https://files.example.com/shot.png',
};

const pick = (overrides: Partial<TfsScenarioPick> = {}): TfsScenarioPick => ({
  attachments: [],
  openUrl: 'https://tfs.example.com/RSMP/_workitems/edit/1632756',
  project: 'RSMP',
  resource: {
    acceptanceCriteria: '<p>可以登录<br>可以退出</p>',
    description: '<p>登录页需要支持<b>记住我</b></p>',
    id: 1632756,
    iterationPath: 'RSMP\\迭代24-2026',
    title: '登录优化',
    workItemType: '用户情景',
  },
  ...overrides,
});

describe('htmlToMarkdown', () => {
  it('keeps the block and inline structure a work item description carries', () => {
    expect(htmlToMarkdown('<p>第一段</p><p>第二段 <b>加粗</b> <i>斜体</i></p>')).toBe(
      '第一段\n\n第二段 **加粗** *斜体*',
    );
  });

  it('renders TFS quotes, lists and links as markdown', () => {
    expect(
      htmlToMarkdown(
        '<blockquote>引用</blockquote><ul><li>一</li><li>二</li></ul><ol><li>首</li></ol>' +
          '<a href="https://tfs.example.com/1">链接</a>',
      ),
    ).toBe('> 引用\n\n- 一\n- 二\n\n1. 首\n\n[链接](https://tfs.example.com/1)');
  });

  it('drops an inline image, whose TFS url needs the session anyway', () => {
    expect(htmlToMarkdown('<p>前<img src="https://tfs.example.com/a.png">后</p>')).toBe('前后');
  });

  // Verbatim `System.Description` of work item #1778683: TFS wraps the whole
  // body in an h3 and the paragraph in another. Writing the markers twice built
  // `### ### 开发一个…`, which is not a heading and showed up literally.
  it('writes one heading marker for a heading nested inside another', () => {
    const html =
      '<h3><article><div style="display:table;font-size:14px;text-align:left;">\n    </div>' +
      '<span style="font-size:14px;"></span></article><article><h3 style="box-sizing:border-box;">' +
      '<article style="box-sizing:border-box;"><img src="http://x/a.png" alt="图像" ' +
      'style="box-sizing:border-box;"><br style="box-sizing:border-box;"></article>' +
      '<article style="box-sizing:border-box;">开发一个智能体接口给上图生成提示词模板时调用。' +
      '</article></h3></article></h3>';

    expect(htmlToMarkdown(html)).toBe('### 开发一个智能体接口给上图生成提示词模板时调用。');
  });

  it('keeps the heading a plain h3 above its paragraphs', () => {
    expect(htmlToMarkdown('<h3>标题</h3><p>正文</p>')).toBe('### 标题\n\n正文');
  });

  it('returns nothing for empty or missing html', () => {
    expect(htmlToMarkdown(undefined)).toBe('');
    expect(htmlToMarkdown('   ')).toBe('');
  });
});

describe('toMarkdownList', () => {
  it('normalises whatever list syntax TFS used into one bullet list', () => {
    expect(toMarkdownList('<p>• 能登录<br>1. 能退出<br>- 能登出</p>')).toBe(
      '- 能登录\n- 能退出\n- 能登出',
    );
  });

  // Verbatim `Microsoft.VSTS.Common.AcceptanceCriteria`: an h3 with a bare `1`.
  it('drops the heading marker TFS wrapped a criterion in', () => {
    expect(toMarkdownList('<h3>1<br><br></h3>')).toBe('- 1');
  });

  it('returns nothing when there is no acceptance criteria', () => {
    expect(toMarkdownList(undefined)).toBe('');
  });
});

describe('buildTfsSection', () => {
  it('maps the description and acceptance criteria into one block', () => {
    const section = buildTfsSection(pick(), labels);

    expect(section).toContain('登录页需要支持**记住我**');
    expect(section).toContain('### 验收标准\n\n- 可以登录\n- 可以退出');
    // The work item is named by the task title and linked from the chip; the body
    // carries no reference quote, so nothing repeats the id or the fields above.
    expect(section).not.toContain('>');
    expect(section).not.toContain('#1632756');
    expect(section).not.toContain('登录优化');
  });

  it('leaves out every part the work item does not carry', () => {
    expect(buildTfsSection({ attachments: [], project: 'RSMP', resource: { id: 7 } }, labels)).toBe(
      '',
    );
  });
});

describe('tfsDraftTitle', () => {
  it('leads with the work item id so the item is findable from the task', () => {
    expect(tfsDraftTitle(pick())).toBe('#1632756 登录优化');
    expect(tfsDraftTitle(pick({ resource: { id: 7 } }))).toBe('#7');
  });
});

describe('chip and attachment helpers', () => {
  it('names one resource by id and several by count', () => {
    expect(tfsDraftChipLabel([pick()])).toBe('TFS #1632756');
    expect(tfsDraftChipLabel([pick(), pick()])).toBe('TFS × 2');
  });

  it('passes on only the attachments that reached storage', () => {
    expect(toDraftAttachments([image, { content: '', name: 'lost.pdf' }])).toEqual([
      { fileId: 'file-1', fileType: 'image/png', name: 'shot.png', size: 0, url: image.url },
    ]);
  });
});

/** A real editor kernel: the append/remove contract is about the document it writes. */
const mountEditor = async (initial: string) => {
  const root = document.createElement('div');
  root.contentEditable = 'true';
  document.body.append(root);

  const editor = new Kernel() as unknown as IEditor;
  editor.registerPlugins([
    CommonPlugin,
    MarkdownPlugin,
    LitexmlPlugin,
    ListPlugin,
    LinkPlugin,
    HRPlugin,
  ]);
  editor.registerPlugin(FilePlugin, {
    handleUpload: async (file: File) => ({ url: `https://files.example.com/${file.name}` }),
  });
  editor.registerPlugin(ImagePlugin, {
    defaultBlockImage: true,
    handleUpload: async (file: File) => ({ url: `https://files.example.com/${file.name}` }),
  });
  editor.setRootElement(root, true);
  if (initial) editor.setDocument('markdown', initial);
  await moment();

  return editor;
};

const body = (editor: IEditor) => String(editor.getDocument('markdown') ?? '');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('appendTfsSectionToEditor', () => {
  it('appends the section after what the user wrote, keeping it intact', async () => {
    const editor = await mountEditor('用户手写的正文');

    await appendTfsSectionToEditor(editor, pick(), labels);

    expect(body(editor)).toBe(
      ['用户手写的正文', '', '---', '', buildTfsSection(pick(), labels), ''].join('\n'),
    );
  });

  it('writes the description and criteria inline, and attaches the files after them', async () => {
    const editor = await mountEditor('用户手写的正文');

    await appendTfsSectionToEditor(editor, pick({ attachments: [image] }), labels);
    const markdown = body(editor);

    expect(markdown).toContain('### 验收标准\n\n- 可以登录\n- 可以退出');
    // The image lands after the last criterion, as a picture rather than a file card.
    expect(markdown).toContain('![shot.png](https://files.example.com/shot.png)');
    // A file card would write the same name as a plain link; only the image form is right.
    expect(markdown).not.toMatch(/^\[shot\.png\]/m);
    expect(markdown.indexOf('- 可以退出') < markdown.indexOf('![shot.png]')).toBe(true);
  });

  it('appends a second pick as another block instead of overwriting the first', async () => {
    const editor = await mountEditor('用户手写的正文');
    await appendTfsSectionToEditor(editor, pick(), labels);
    await appendTfsSectionToEditor(
      editor,
      pick({
        project: 'RSMP',
        resource: { ...pick().resource, description: '<p>第二个故事</p>', id: 42 },
      }),
      labels,
    );

    const markdown = body(editor);
    expect(markdown).toContain('登录页需要支持**记住我**');
    expect(markdown).toContain('第二个故事');
    expect(markdown.indexOf('记住我') < markdown.indexOf('第二个故事')).toBe(true);
    expect(markdown.startsWith('用户手写的正文')).toBe(true);
    // One rule separates the two blocks.
    expect(markdown.match(/^---$/gm)).toHaveLength(2);
  });

  it('writes a first pick into an empty body with no leading rule', async () => {
    const editor = await mountEditor('');

    await appendTfsSectionToEditor(editor, pick(), labels);

    expect(body(editor).startsWith('登录页需要支持')).toBe(true);
    expect(body(editor)).not.toContain('---');
  });

  it('returns only the ids it added', async () => {
    const editor = await mountEditor('用户手写的正文');

    const ids = await appendTfsSectionToEditor(editor, pick(), labels);

    const xml = String(editor.getDocument('litexml'));
    for (const id of ids) expect(xml).toContain(`id="${id}"`);
    expect(ids).not.toContain(
      [...xml.matchAll(/id="([^"]+)"/g)][0][1], // the paragraph the user typed
    );
    expect(ids.length).toBeGreaterThan(2);
  });

  it('adds nothing without an editor', async () => {
    expect(await appendTfsSectionToEditor(undefined, pick(), labels)).toEqual([]);
  });
});

describe('removeTfsBlocksFromEditor', () => {
  it('takes back the whole block and keeps the hand-written body', async () => {
    const editor = await mountEditor('用户手写的正文');
    const ids = await appendTfsSectionToEditor(editor, pick({ attachments: [image] }), labels);

    removeTfsBlocksFromEditor(editor, ids);
    await moment();

    expect(body(editor)).toBe('用户手写的正文\n');
  });

  it('removes only the block it is given when the body also carries a second pick', async () => {
    const editor = await mountEditor('用户手写的正文');
    const first = await appendTfsSectionToEditor(editor, pick(), labels);
    await appendTfsSectionToEditor(
      editor,
      pick({ resource: { ...pick().resource, description: '<p>第二个故事</p>', id: 42 } }),
      labels,
    );

    removeTfsBlocksFromEditor(editor, first);
    await moment();

    const markdown = body(editor);
    expect(markdown).not.toContain('记住我');
    expect(markdown).toContain('第二个故事');
    expect(markdown.startsWith('用户手写的正文')).toBe(true);
  });

  it('takes back every pick at once when the chip holds more than one', async () => {
    const editor = await mountEditor('用户手写的正文');
    const first = await appendTfsSectionToEditor(editor, pick({ attachments: [image] }), labels);
    const second = await appendTfsSectionToEditor(
      editor,
      pick({ attachments: [image], resource: { ...pick().resource, id: 42 }, openUrl: undefined }),
      labels,
    );

    // The chip removes all picks in one go; ids from a later pick are nested in
    // blocks an earlier id already took out, so removal must not throw on them.
    expect(() => removeTfsBlocksFromEditor(editor, [...first, ...second])).not.toThrow();
    await moment();

    expect(body(editor)).toBe('用户手写的正文\n');
  });

  it('does nothing without ids or an editor', () => {
    expect(() => removeTfsBlocksFromEditor(undefined, ['a'])).not.toThrow();
    const editor = { getLexicalEditor: () => null } as unknown as IEditor;
    expect(() => removeTfsBlocksFromEditor(editor, ['a'])).not.toThrow();
  });
});
