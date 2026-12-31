// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TfsClient } from './client';
import { requestTfs } from './transport';

vi.mock('./transport', () => ({ requestTfs: vi.fn() }));

const client = new TfsClient('https://tfs.example.com/Collection', {
  authType: 'pat',
  secret: 'test-only-token',
  username: '',
});
vi.mock('./connection', () => ({
  TfsConnectionService: class {
    async client() {
      return client;
    }
  },
}));

const { createTfsToolService, toView } = await import('./toolService');

const json = (data: unknown) => ({ body: Buffer.from(JSON.stringify(data)) });
const collection = 'https://tfs.example.com/Collection';
const typePath = `/Demo/_apis/wit/workitemtypes/${encodeURIComponent('用户情景')}`;

const typeFields = [
  { alwaysRequired: true, helpText: '标题', name: '标题', referenceName: 'System.Title' },
  {
    alwaysRequired: true,
    defaultValue: '新建',
    name: '状态',
    referenceName: 'System.State',
  },
  { alwaysRequired: true, name: '优先级别', referenceName: 'Custom.Prio' },
  { alwaysRequired: false, name: '优先级', referenceName: 'Custom.Aux' },
];

const expanded = [
  { allowedValues: [], name: '标题', referenceName: 'System.Title' },
  {
    allowedValues: ['测试通过', '活动', '新建', '已关闭'],
    defaultValue: '新建',
    name: '状态',
    referenceName: 'System.State',
  },
  {
    allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
    name: '优先级别',
    referenceName: 'Custom.Prio',
  },
  { allowedValues: ['A', 'B'], name: '优先级', referenceName: 'Custom.Aux' },
];

const calls: { path: string; query: Record<string, string | undefined> }[] = [];
const routeTfs = (handler?: (path: string) => unknown) => {
  vi.mocked(requestTfs).mockImplementation(async (_base, _credentials, path, query) => {
    calls.push({ path, query: query ?? {} });
    if (handler) {
      const custom = handler(path);
      if (custom !== undefined) return json(custom);
    }
    if (path === typePath)
      return json({ description: '情景', fields: typeFields, name: '用户情景' });
    if (path === `${typePath}/fields`) return json({ value: expanded });
    throw new Error(`unexpected TFS path: ${path}`);
  });
};

const newService = () => createTfsToolService({} as any, { userId: 'user-1' });

afterEach(() => {
  vi.resetAllMocks();
  calls.length = 0;
});

describe('createTfsToolService.listWorkItemTypes', () => {
  it('keeps the plain list call to a single request', async () => {
    routeTfs((path) =>
      path === '/Demo/_apis/wit/workitemtypes'
        ? { value: [{ description: '情景', name: '用户情景' }] }
        : undefined,
    );

    const types = await newService().listWorkItemTypes({ project: 'Demo' });

    expect(types).toEqual([{ description: '情景', name: '用户情景' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/Demo/_apis/wit/workitemtypes');
  });

  it('reads the type once, then adds the real choices for its required fields', async () => {
    routeTfs();

    const [type] = await newService().listWorkItemTypes({ project: 'Demo', type: '用户情景' });

    // One type read (fast path) plus one bulk picklist read for the required fields.
    expect(calls.map((call) => call.path)).toEqual([typePath, `${typePath}/fields`]);
    expect(calls[1].query).toMatchObject({ $expand: 'allowedValues' });

    const byRef = Object.fromEntries(type.fields!.map((field) => [field.referenceName, field]));
    expect(byRef['System.State']).toMatchObject({
      allowedValues: ['测试通过', '活动', '新建', '已关闭'],
      defaultValue: '新建',
    });
    expect(byRef['Custom.Prio']).toMatchObject({
      allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
    });
    // Only alwaysRequired fields are enriched: the optional field keeps the fast metadata shape.
    expect(byRef['Custom.Aux'].allowedValues).toBeUndefined();
    expect(byRef['System.Title'].allowedValues).toBeUndefined();
  });

  it('still returns the fast metadata when the picklist read fails', async () => {
    routeTfs((path) => {
      if (path === `${typePath}/fields`) throw new Error('TFS_REQUEST_FAILED (HTTP 503): busy');
      return undefined;
    });

    const [type] = await newService().listWorkItemTypes({ project: 'Demo', type: '用户情景' });

    expect(type.fields).toHaveLength(4);
    expect(type.fields![1]).toMatchObject({ defaultValue: '新建', referenceName: 'System.State' });
    expect(calls).toHaveLength(2);
  });
});

describe('createTfsToolService.createWorkItem', () => {
  it('never writes when required fields are missing and asks for their choices once', async () => {
    routeTfs();

    const result = (await newService().createWorkItem({
      project: 'Demo',
      title: 't',
      type: '用户情景',
    })) as any;

    expect(result.missing).toBeDefined();
    expect(calls.map((call) => call.path)).toEqual([typePath, `${typePath}/fields`]);
    expect(calls.some((call) => call.path.includes('/_apis/wit/workitems'))).toBe(false);
    expect(collection).toContain('https://tfs.example.com');
  });
});

describe('toView', () => {
  it('maps target date, closed date and effort off the TFS reference names', () => {
    const view = toView({
      fields: {
        'Microsoft.VSTS.Common.ClosedDate': '2026-12-14T02:00:00.000Z',
        'Microsoft.VSTS.Scheduling.CompletedWork': 8,
        'Microsoft.VSTS.Scheduling.Effort': '3.5',
        'Microsoft.VSTS.Scheduling.OriginalEstimate': 10,
        'Microsoft.VSTS.Scheduling.RemainingWork': 0,
        'Microsoft.VSTS.Scheduling.StoryPoints': 5,
        'Microsoft.VSTS.Scheduling.TargetDate': '2026-12-31T16:00:00.000Z',
        'System.State': '已关闭',
        'System.Title': '值班',
      },
      id: 979552,
    });

    expect(view).toMatchObject({
      closedDate: '2026-12-14T02:00:00.000Z',
      completedWork: 8,
      effort: 3.5,
      id: 979552,
      originalEstimate: 10,
      remainingWork: 0,
      state: '已关闭',
      storyPoints: 5,
      targetDate: '2026-12-31T16:00:00.000Z',
      title: '值班',
    });
  });

  it('omits the date and effort keys when the item has no such field', () => {
    const view = toView({ fields: { 'System.Title': 't' }, id: 7 });

    expect(Object.keys(view).sort()).toEqual([
      'assignedTo',
      'changedDate',
      'id',
      'state',
      'title',
      'workItemType',
    ]);
  });

  it('ignores non-numeric effort values', () => {
    const view = toView({
      fields: {
        'Microsoft.VSTS.Scheduling.CompletedWork': 'many',
        'Microsoft.VSTS.Scheduling.RemainingWork': Number.NaN,
      },
      id: 8,
    });

    expect('completedWork' in view).toBe(false);
    expect('remainingWork' in view).toBe(false);
  });
});
