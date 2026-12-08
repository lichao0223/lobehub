import { describe, expect, it } from 'vitest';

import {
  scenarioLabel,
  scenarioOpenUrl,
  toScenarioImages,
  toScenarioSelection,
} from './TfsScenarioModal';

const story = {
  acceptanceCriteria: '<p>可以登录</p>',
  areaPath: 'RSMP\\平台',
  assignedTo: '肖志华',
  description: '<p>登录页需要支持<b>记住我</b></p>',
  id: 1632756,
  iterationPath: 'RSMP\\迭代24-2026',
  state: '活动',
  title: '登录优化',
};

describe('toScenarioSelection', () => {
  it('carries the story fields the model needs into one text selection', () => {
    const selection = toScenarioSelection('RSMP', story);

    expect(selection.type).toBe('text');
    expect(selection.source).toBe('text');
    expect(selection.id).toBe('tfs-story-1632756');
    expect(selection.preview).toBe('[活动] #1632756 登录优化');
    for (const line of [
      '项目：RSMP',
      '工作项 ID：1632756',
      '标题：登录优化',
      '状态：活动',
      '指派给：肖志华',
      '区域路径：RSMP\\平台',
      '迭代路径：RSMP\\迭代24-2026',
      '描述：登录页需要支持 记住我',
      '验收标准：可以登录',
    ])
      expect(selection.content).toContain(line);
  });

  it('appends each attached document under its own name', () => {
    const selection = toScenarioSelection('RSMP', story, [
      { content: '需求文档正文', name: '需求说明.docx' },
      { content: '   ', name: 'empty.txt' },
    ]);

    expect(selection.content).toContain('附件「需求说明.docx」：\n需求文档正文');
    // An unreadable attachment is still named: the model must know it exists.
    expect(selection.content).toContain('附件「empty.txt」：无法解析为文本');
  });

  it('points at the turn image instead of calling a stored image unparseable', () => {
    const selection = toScenarioSelection('RSMP', story, [
      { content: '', fileId: 'file-1', mimeType: 'image/png', name: 'shot.png' },
    ]);

    // The image itself travels as a real attachment; the text must not claim it is lost.
    expect(selection.content).toContain('附件「shot.png」：图片，见本轮附图');
    expect(selection.content).not.toContain('无法解析为文本');
  });

  it('names an image whose upload failed instead of calling it a document', () => {
    const selection = toScenarioSelection('RSMP', story, [
      { content: '', mimeType: 'image/png', name: 'quota.png' },
    ]);

    expect(selection.content).toContain('附件「quota.png」：图片，未能载入');
    expect(selection.content).not.toContain('无法解析为文本');
  });

  it('omits the fields the story does not carry', () => {
    const selection = toScenarioSelection('RSMP', { id: 1, title: '只有标题' });

    expect(selection.content).toBe('项目：RSMP\n工作项 ID：1\n标题：只有标题');
  });

  it('reports in-body images the cap left out instead of saying nothing', () => {
    const selection = toScenarioSelection('RSMP', story, [
      { content: '正文共 12 张图片，本轮只载入了前 10 张，其余未读取。', name: '更多正文图片' },
    ]);

    // A plain-text line: the model learns the description had more pictures.
    expect(selection.content).toContain('附件「更多正文图片」：\n正文共 12 张图片');
  });
});

describe('scenarioLabel', () => {
  it('always pairs the id with the title, never a bare id', () => {
    expect(scenarioLabel({ id: 343748, title: '数据模型对象关系图显示' })).toBe(
      '#343748 数据模型对象关系图显示',
    );
    expect(scenarioLabel({ id: 343748 })).toBe('#343748');
  });

  it('leads with the state, so new and active stories are told apart', () => {
    expect(scenarioLabel({ id: 1632756, state: '活动', title: '登录优化' })).toBe(
      '[活动] #1632756 登录优化',
    );
    expect(scenarioLabel({ id: 1632756, state: '新建', title: '登录优化' })).toBe(
      '[新建] #1632756 登录优化',
    );
  });

  it('shows no empty bracket when the story carries no state', () => {
    expect(scenarioLabel({ id: 343748, state: '', title: '数据模型对象关系图显示' })).toBe(
      '#343748 数据模型对象关系图显示',
    );
    expect(scenarioLabel({ id: 343748, state: '' })).toBe('#343748');
  });
});

describe('scenarioOpenUrl', () => {
  const collection = 'http://dev.tellhowsoft.com/DefaultCollection';

  it('opens the picked story as a card on its sprint taskboard', () => {
    // The shape the sprint view itself links to, with the card opened. The
    // iteration path carries its root project level, so it lands as two segments.
    expect(
      scenarioOpenUrl(collection, 'RSMP', { id: 1688123, iterationPath: 'RSMP\\迭代24-2026' }),
    ).toBe(
      `${collection}/RSMP/_sprints/taskboard/RSMP/RSMP/${encodeURIComponent('迭代24-2026')}?workitem=1688123`,
    );
  });

  it('escapes every level of a nested iteration path', () => {
    expect(
      scenarioOpenUrl(collection, 'RSMP', { id: 5, iterationPath: 'RSMP\\迭代24-2026\\Sprint 1' }),
    ).toBe(
      `${collection}/RSMP/_sprints/taskboard/RSMP/RSMP/${encodeURIComponent('迭代24-2026')}/Sprint%201?workitem=5`,
    );
  });

  it('falls back to the work item page when the story has no iteration', () => {
    // A story outside any sprint still has to be readable somewhere.
    expect(scenarioOpenUrl(collection, 'RSMP', { id: 1762341 })).toBe(
      `${collection}/RSMP/_workitems/edit/1762341`,
    );
  });

  it('builds the link from the connection, not from anything the story carries', () => {
    // The story only supplies the id and iteration; the project is what the picker chose.
    expect(scenarioOpenUrl(collection, 'Another', { id: 7, iterationPath: 'Another\\S1' })).toBe(
      `${collection}/Another/_sprints/taskboard/Another/Another/S1?workitem=7`,
    );
  });

  it('gives no link before a story is picked', () => {
    expect(scenarioOpenUrl(collection, 'RSMP', undefined)).toBeUndefined();
  });

  it('gives no link when the deployment has no collection URL', () => {
    // Without it the URL would be relative and lead nowhere useful.
    expect(scenarioOpenUrl(null, 'RSMP', { id: 1 })).toBeUndefined();
    expect(scenarioOpenUrl(undefined, 'RSMP', { id: 1 })).toBeUndefined();
    expect(scenarioOpenUrl('', 'RSMP', { id: 1 })).toBeUndefined();
  });

  it('gives no link for a project that is not one path segment', () => {
    expect(scenarioOpenUrl(collection, '', { id: 1 })).toBeUndefined();
    expect(scenarioOpenUrl(collection, 'RSMP/sub', { id: 1 })).toBeUndefined();
  });

  it('skips a broken iteration path instead of opening the wrong board', () => {
    // `..` in an iteration would address another board, so the work item page is used.
    expect(scenarioOpenUrl(collection, 'RSMP', { id: 9, iterationPath: '..\\迭代24' })).toBe(
      `${collection}/RSMP/_workitems/edit/9`,
    );
  });
});

describe('toScenarioImages', () => {
  it('turns the stored images into already-uploaded composer drafts', () => {
    const images = toScenarioImages([
      { content: '', fileId: 'file-1', mimeType: 'image/png', name: 'shot.png', url: '/f/file-1' },
      { content: '需求正文', name: '需求说明.docx' },
      { content: '', name: 'broken.png' },
    ]);

    // Only a stored image reaches `fileIds`; a document and a failed image are text.
    expect(images).toEqual([
      {
        file: expect.objectContaining({ name: 'shot.png', type: 'image/png' }),
        fileType: 'image/png',
        fileUrl: '/f/file-1',
        id: 'file-1',
        previewUrl: '/f/file-1',
        status: 'success',
      },
    ]);
  });
});
