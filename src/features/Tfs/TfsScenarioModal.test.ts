/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resourceGroupOf,
  ScenarioContent,
  scenarioLabel,
  scenarioOpenUrl,
  toScenarioFiles,
  toScenarioSelection,
  withoutProjectPrefix,
} from './TfsScenarioModal';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// The modal's own chrome is what these tests assert; the base-ui select needs a
// motion provider the unit environment does not install.
vi.mock('@/components/SearchableSelect', () => ({ SearchableSelect: () => null }));
vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  attachments: [] as { content: string; fileId?: string; mimeType?: string; name: string }[],
  resources: [] as unknown[],
  truncate: false,
  validating: false,
}));

vi.mock('@/services/tfs', () => ({
  tfsService: {
    query: vi.fn(async () => ({
      userStoryAttachments: { items: mocks.attachments },
    })),
  },
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: unknown) => unknown) =>
    selector({ updatePreference: vi.fn(async () => {}) }),
}));

vi.mock('./useTfsConnection', () => ({
  useTfsConnection: () => ({
    connection: {
      collectionUrl: 'https://tfs.example.com/DefaultCollection',
      configured: true,
      identity: { login: 'me', updatedAt: '2026-12-01T00:00:00Z' },
    },
  }),
}));

vi.mock('./useTfsPickerPages', () => ({
  useTfsPickerPages: () => ({ items: [{ id: 'id', name: 'RSMP' }], isValidating: false }),
}));

// The search round trip is what the real hook owns; here the list is the input.
vi.mock('@/store/tfs/action', () => ({
  useTfsData: (params: { search?: string }) => ({
    data: {
      resources: { items: params.search ? [] : mocks.resources, truncated: mocks.truncate },
    },
    isValidating: mocks.validating,
  }),
}));

afterEach(cleanup);

beforeEach(() => {
  mocks.attachments = [];
  mocks.resources = [];
  mocks.truncate = false;
  mocks.validating = false;
});

const story = {
  acceptanceCriteria: '<p>可以登录</p>',
  areaPath: 'RSMP\\平台',
  assignedTo: '肖志华',
  description: '<p>登录页需要支持<b>记住我</b></p>',
  id: 1632756,
  iterationPath: 'RSMP\\迭代24-2026',
  state: '活动',
  title: '登录优化',
  workItemType: '用户情景',
};

const resource = (id: number, title: string, workItemType?: string) => ({
  id,
  state: '活动',
  title,
  workItemType,
});

describe('toScenarioSelection', () => {
  it('carries the resource fields the model needs into one text selection', () => {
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

  it('names the selection by the work item type', () => {
    expect(toScenarioSelection('RSMP', story).title).toBe('TFS 用户情景 #1632756');
    expect(toScenarioSelection('RSMP', { ...story, workItemType: 'Bug' }).title).toBe(
      'TFS Bug #1632756',
    );
  });

  it('names each stored document instead of inlining its text', () => {
    const selection = toScenarioSelection('RSMP', story, [
      {
        content: '',
        fileId: 'file-doc',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        name: '需求说明.docx',
      },
      // An attachment that never reached storage is still named: the model must
      // know it existed.
      { content: '', mimeType: 'text/plain', name: 'empty.txt' },
    ]);

    // The text travels through the file, not the selection: inlining it here
    // would cap a long document and leave no handle to read past the cap.
    expect(selection.content).toContain('附件「需求说明.docx」：文档，见本轮附件');
    expect(selection.content).toContain('附件「empty.txt」：未能载入');
    expect(selection.content).not.toContain('需求文档正文');
  });

  it('keeps the note that a cap left attachments out', () => {
    const selection = toScenarioSelection('RSMP', story, [
      { content: '附件共 12 个，本轮只载入了前 10 个，其余 2 个未读取。', name: '更多附件' },
    ]);

    expect(selection.content).toContain('附件「更多附件」：\n附件共 12 个');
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

  it('omits the fields the resource does not carry', () => {
    const selection = toScenarioSelection('RSMP', { id: 1, title: '只有标题' });

    expect(selection.content).toBe('项目：RSMP\n工作项 ID：1\n标题：只有标题');
  });
});

describe('resourceGroupOf', () => {
  it('splits the two listed types, and treats a missing type as a story', () => {
    expect(resourceGroupOf({ workItemType: 'Bug' })).toBe('bug');
    expect(resourceGroupOf({ workItemType: '用户情景' })).toBe('story');
    expect(resourceGroupOf({ workItemType: 'User Story' })).toBe('story');
    expect(resourceGroupOf({})).toBe('story');
  });
});

describe('scenarioLabel', () => {
  it('always pairs the id with the title, never a bare id', () => {
    expect(scenarioLabel({ id: 343748, title: '数据模型对象关系图显示' })).toBe(
      '#343748 数据模型对象关系图显示',
    );
    expect(scenarioLabel({ id: 343748 })).toBe('#343748');
  });

  it('leads with the state, so new and active items are told apart', () => {
    expect(scenarioLabel({ id: 1632756, state: '活动', title: '登录优化' })).toBe(
      '[活动] #1632756 登录优化',
    );
    expect(scenarioLabel({ id: 1632756, state: '新建', title: '登录优化' })).toBe(
      '[新建] #1632756 登录优化',
    );
  });

  it('shows no empty bracket when the resource carries no state', () => {
    expect(scenarioLabel({ id: 343748, state: '', title: '数据模型对象关系图显示' })).toBe(
      '#343748 数据模型对象关系图显示',
    );
    expect(scenarioLabel({ id: 343748, state: '' })).toBe('#343748');
  });
});

describe('withoutProjectPrefix', () => {
  it('drops the project root the picker already shows', () => {
    expect(withoutProjectPrefix('RSMP', 'RSMP\\迭代24-2026')).toBe('迭代24-2026');
  });

  it('leaves a path rooted in another project untouched', () => {
    expect(withoutProjectPrefix('RSMP', 'Other\\迭代24-2026')).toBe('Other\\迭代24-2026');
  });

  it('returns nothing when the resource has no iteration', () => {
    expect(withoutProjectPrefix('RSMP')).toBeUndefined();
    expect(withoutProjectPrefix('RSMP', '')).toBe('');
  });
});

describe('scenarioOpenUrl', () => {
  const collection = 'http://dev.tellhowsoft.com/DefaultCollection';

  it('opens the picked resource as a card on its sprint taskboard', () => {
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

  it('falls back to the work item page when the resource has no iteration', () => {
    // A work item outside any sprint still has to be readable somewhere.
    expect(scenarioOpenUrl(collection, 'RSMP', { id: 1762341 })).toBe(
      `${collection}/RSMP/_workitems/edit/1762341`,
    );
  });

  it('builds the link from the connection, not from anything the resource carries', () => {
    // The resource only supplies the id and iteration; the project is what the picker chose.
    expect(scenarioOpenUrl(collection, 'Another', { id: 7, iterationPath: 'Another\\S1' })).toBe(
      `${collection}/Another/_sprints/taskboard/Another/Another/S1?workitem=7`,
    );
  });

  it('gives no link before a resource is picked', () => {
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

describe('toScenarioFiles', () => {
  it('keeps the size the stored file reports, not a placeholder', () => {
    // The regression: a hardcoded 0 made every TFS image chip read "0.0 KB".
    const [file] = toScenarioFiles([
      {
        content: '',
        fileId: 'file-1',
        mimeType: 'image/png',
        name: 'shot.png',
        size: 12_345,
        url: '/f/file-1',
      },
    ]);

    expect(file.file.size).toBe(12_345);
  });

  it('turns stored documents and images into composer drafts alike', () => {
    const files = toScenarioFiles([
      { content: '', fileId: 'file-1', mimeType: 'image/png', name: 'shot.png', url: '/f/file-1' },
      {
        content: '',
        fileId: 'file-doc',
        mimeType: 'application/pdf',
        name: '需求说明.pdf',
        url: '/f/file-doc',
      },
      // An attachment that never reached storage has no id to send.
      { content: '', name: 'broken.png' },
    ]);

    // Both reach `fileIds`, which is the only channel that carries a document's
    // text; a failed upload has nothing to send.
    expect(files).toEqual([
      {
        file: expect.objectContaining({ name: 'shot.png', type: 'image/png' }),
        fileType: 'image/png',
        fileUrl: '/f/file-1',
        id: 'file-1',
        previewUrl: '/f/file-1',
        status: 'success',
      },
      {
        file: expect.objectContaining({ name: '需求说明.pdf', type: 'application/pdf' }),
        fileType: 'application/pdf',
        fileUrl: '/f/file-doc',
        id: 'file-doc',
        // A document chip renders a file icon, not a thumbnail.
        previewUrl: undefined,
        status: 'success',
      },
    ]);
  });
});

const renderContent = (initial?: { project?: string }) =>
  render(createElement(ScenarioContent, { initial, onPicked: vi.fn() }));

describe('ScenarioContent', () => {
  it('lists user stories and bugs as two headed groups with their counts', () => {
    mocks.resources = [
      resource(1, '登录优化', '用户情景'),
      resource(2, '导出超时', '用户情景'),
      resource(3, '打印错位', 'Bug'),
    ];
    renderContent({ project: 'RSMP' });

    // The two headers carry the type icon and the type name; the requirement is
    // that both groups show at once, so a Bug never hides under the stories.
    expect(screen.getByText('tfsScenario.group.story')).toBeInTheDocument();
    expect(screen.getByText('tfsScenario.group.bug')).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('draws only the groups that have items', () => {
    mocks.resources = [resource(1, '登录优化', '用户情景')];
    renderContent({ project: 'RSMP' });

    expect(screen.getByText('tfsScenario.group.story')).toBeInTheDocument();
    expect(screen.queryByText('tfsScenario.group.bug')).toBeNull();
  });

  it('disables attach until a project is chosen', () => {
    renderContent();

    // A project is what the list is scoped by; without one there is nothing to attach.
    expect(screen.getByText('tfsScenario.pickProject')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'tfsScenario.confirm' })).toBeDisabled();
  });

  it('disables attach until a row is picked, then enables it', () => {
    mocks.resources = [resource(1, '登录优化', '用户情景')];
    renderContent({ project: 'RSMP' });

    expect(screen.getByRole('button', { name: 'tfsScenario.confirm' })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: /登录优化/ }));

    expect(screen.getByRole('radio', { name: /登录优化/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'tfsScenario.confirm' })).toBeEnabled();
  });

  it('shows the search empty state with the query and a way to clear it', () => {
    vi.useFakeTimers();
    renderContent({ project: 'RSMP' });

    fireEvent.change(screen.getByPlaceholderText('tfsScenario.workItem'), {
      target: { value: '登录' },
    });
    // The query reaches TFS only after the typing pause.
    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByText('tfsScenario.searchEmpty')).toBeInTheDocument();
    expect(screen.getByText('tfsScenario.searchEmptyHint')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.clearSearch' }));

    expect(screen.getByPlaceholderText('tfsScenario.workItem')).toHaveValue('');
    vi.useRealTimers();
  });

  it('shows the project empty state when nothing is assigned, not the search one', () => {
    renderContent({ project: 'RSMP' });

    expect(screen.getByText('tfsScenario.empty')).toBeInTheDocument();
    expect(screen.queryByText('tfsScenario.searchEmpty')).toBeNull();
  });

  it('passes the raw pick after the composer selection for task-draft callers', async () => {
    mocks.resources = [story];
    mocks.attachments = [
      {
        content: '',
        fileId: 'file-doc',
        mimeType: 'application/pdf',
        name: '需求说明.pdf',
      },
    ];
    const onPicked = vi.fn();
    render(createElement(ScenarioContent, { initial: { project: 'RSMP' }, onPicked }));

    fireEvent.click(screen.getByRole('radio', { name: /登录优化/ }));
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.confirm' }));

    await waitFor(() => expect(onPicked).toHaveBeenCalledTimes(1));
    const [selection, files, pick] = onPicked.mock.calls[0];
    expect(selection.id).toBe('tfs-story-1632756');
    expect(files).toHaveLength(1);
    expect(pick).toEqual({
      attachments: mocks.attachments,
      // The "open in TFS" target is resolved from the mocked connection, so a
      // task draft can link the block it writes.
      openUrl: expect.stringContaining('workitem=1632756'),
      project: 'RSMP',
      resource: story,
    });
  });
});
