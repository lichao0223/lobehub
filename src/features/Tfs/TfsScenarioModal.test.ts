import { describe, expect, it } from 'vitest';

import { scenarioLabel, toScenarioSelection } from './TfsScenarioModal';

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
    expect(selection.preview).toBe('#1632756 登录优化');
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

  it('omits the fields the story does not carry', () => {
    const selection = toScenarioSelection('RSMP', { id: 1, title: '只有标题' });

    expect(selection.content).toBe('项目：RSMP\n工作项 ID：1\n标题：只有标题');
  });
});

describe('scenarioLabel', () => {
  it('always pairs the id with the title, never a bare id', () => {
    expect(scenarioLabel({ id: 343748, title: '数据模型对象关系图显示' })).toBe(
      '#343748 数据模型对象关系图显示',
    );
    expect(scenarioLabel({ id: 343748 })).toBe('#343748');
  });
});
