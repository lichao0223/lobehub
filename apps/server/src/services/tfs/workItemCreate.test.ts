// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { TfsClient } from './client';
import { requestTfs } from './transport';
import { TfsWorkItemCreateService } from './workItemCreate';
import { TfsWorkItemsService } from './workItems';

vi.mock('./transport', () => ({ requestTfs: vi.fn() }));

const collection = 'https://tfs.example.com/Collection';
const client = new TfsClient(collection, {
  authType: 'pat',
  secret: 'test-only-token',
  username: '',
});
const workItems = new TfsWorkItemsService(client);
const service = new TfsWorkItemCreateService(client, workItems);

const json = (data: unknown) => ({ body: Buffer.from(JSON.stringify(data)) });

const parent = {
  'Microsoft.VSTS.Scheduling.TargetDate': '2026-03-31T16:00:00.000Z',
  'System.AreaPath': 'RSMP\\平台',
  'System.AssignedTo': { displayName: '李超', uniqueName: 'TELLHOW\\lichao' },
  'System.IterationPath': 'RSMP\\迭代5-2026',
};

type Call = {
  path: string;
  query: Record<string, string | undefined>;
  write?: { body: string; contentType: string };
};

/** Routes the parent detail read to `parentFields`, everything else to the created item. */
const mockTfs = (parentFields: Record<string, unknown> | null = parent) => {
  const calls: Call[] = [];
  vi.mocked(requestTfs).mockImplementation(
    async (_base, _credentials, path, query, _accept, write) => {
      calls.push({ path, query: query ?? {}, write });
      if (path === '/_apis/wit/workitems')
        return json({ value: parentFields ? [{ fields: parentFields, id: 1475545 }] : [] });
      if (path.includes('/_apis/wit/workitems/$')) return json({ id: 9001, rev: 1 });
      return json({ value: [] });
    },
  );
  return calls;
};

const patch = (calls: Call[]) => JSON.parse(calls.at(-1)!.write!.body) as any[];

describe('TfsWorkItemCreateService.create – inheritance', () => {
  it('inherits the four parent fields when the caller gives none of them', async () => {
    const calls = mockTfs();
    const result = await service.create({
      activity: '开发',
      description: '完成情景「1475545」的代码开发工作。',
      originalEstimate: 8,
      parentId: 1475545,
      project: 'RSMP',
      remainingWork: 8,
      title: 'OS245 流程合并加锁问题代码开发',
      type: '任务',
    });

    expect('created' in result).toBe(true);
    if (!('created' in result)) return;
    expect(result.created.inherited).toEqual([
      'Microsoft.VSTS.Scheduling.TargetDate',
      'System.AreaPath',
      'System.AssignedTo',
      'System.IterationPath',
    ]);
    const body = patch(calls);
    const value = (field: string) => body.find((entry) => entry.path === `/fields/${field}`)?.value;
    expect(value('System.AreaPath')).toBe('RSMP\\平台');
    expect(value('System.IterationPath')).toBe('RSMP\\迭代5-2026');
    expect(value('System.AssignedTo')).toBe('李超 <TELLHOW\\lichao>');
    expect(value('Microsoft.VSTS.Scheduling.TargetDate')).toBe('2026-03-31T16:00:00.000Z');
  });

  it('keeps a caller-supplied value instead of overwriting it from the parent', async () => {
    const calls = mockTfs();
    const result = await service.create({
      activity: '开发',
      areaPath: 'RSMP\\其他',
      assignedTo: '王五',
      description: 'd',
      iterationPath: 'RSMP\\迭代6-2026',
      originalEstimate: 4,
      parentId: 1475545,
      project: 'RSMP',
      remainingWork: 4,
      targetDate: '2026-06-30',
      title: 't',
      type: '任务',
    });

    if (!('created' in result)) throw new Error('expected a created item');
    expect(result.created.inherited).toEqual([]);
    const value = (field: string) =>
      patch(calls).find((entry) => entry.path === `/fields/${field}`)?.value;
    expect(value('System.AreaPath')).toBe('RSMP\\其他');
    expect(value('System.AssignedTo')).toBe('王五');
    expect(value('System.IterationPath')).toBe('RSMP\\迭代6-2026');
    expect(value('Microsoft.VSTS.Scheduling.TargetDate')).toBe('2026-06-30T00:00:00.000Z');
  });

  it('cannot inherit from a parent that does not exist', async () => {
    mockTfs(null);
    await expect(
      service.create({ parentId: 404, project: 'RSMP', title: 't', type: '任务' }),
    ).rejects.toThrow('TFS_NOT_FOUND');
  });

  it('inherits nothing when no parent is given', async () => {
    const calls = mockTfs();
    const result = await service.create({
      activity: '开发',
      areaPath: 'RSMP',
      assignedTo: 'TELLHOW\\lichao',
      description: 'd',
      iterationPath: 'RSMP\\迭代5-2026',
      originalEstimate: 2,
      project: 'RSMP',
      remainingWork: 2,
      targetDate: '2026-12-31',
      title: 't',
      type: '任务',
    });

    if (!('created' in result)) throw new Error('expected a created item');
    expect(result.created.inherited).toEqual([]);
    // No parent: the parent detail read never happens.
    expect(calls.some((call) => call.path === '/_apis/wit/workitems')).toBe(false);
    expect(patch(calls).some((entry) => entry.path === '/relations/-')).toBe(false);
  });
});

describe('TfsWorkItemCreateService.create – required fields', () => {
  it('lists every missing RSMP task field at once, not just the first', async () => {
    const calls = mockTfs();
    const result = await service.create({ project: 'RSMP', title: 't', type: '任务' });

    if (!('missing' in result)) throw new Error('expected a gap report');
    expect(result.missing.map((field) => field.field)).toEqual([
      'System.AreaPath',
      'System.IterationPath',
      'System.AssignedTo',
      'System.Description',
      'Microsoft.VSTS.Common.Activity',
      'Microsoft.VSTS.Scheduling.OriginalEstimate',
      'Microsoft.VSTS.Scheduling.RemainingWork',
      'Microsoft.VSTS.Scheduling.TargetDate',
    ]);
    // Every gap names where a real value may come from — no default is invented.
    for (const field of result.missing) expect(field.hint).toBeTruthy();
    // Nothing is submitted while a required field is missing.
    expect(calls.some((call) => call.write)).toBe(false);
  });

  it('still reports the gaps a parent cannot fill', async () => {
    const calls = mockTfs({ 'System.AreaPath': 'RSMP', 'System.IterationPath': 'RSMP\\迭代5' });
    const result = await service.create({
      parentId: 1475545,
      project: 'RSMP',
      title: 't',
      type: '任务',
    });

    if (!('missing' in result)) throw new Error('expected a gap report');
    expect(result.missing.map((field) => field.field)).toEqual([
      'System.AssignedTo',
      'System.Description',
      'Microsoft.VSTS.Common.Activity',
      'Microsoft.VSTS.Scheduling.OriginalEstimate',
      'Microsoft.VSTS.Scheduling.RemainingWork',
      'Microsoft.VSTS.Scheduling.TargetDate',
    ]);
    expect(calls.some((call) => call.write)).toBe(false);
  });

  it('applies no RSMP rule to another project or type', async () => {
    const calls = mockTfs();
    const result = await service.create({ project: 'Demand', title: 't', type: 'Bug' });

    expect('created' in result).toBe(true);
    expect(patch(calls).map((entry) => entry.path)).toEqual(['/fields/System.Title']);
  });
});

describe('TfsWorkItemCreateService.create – RSMP 用户情景 required fields', () => {
  it('lists the seven fields the live collection named, and submits nothing', async () => {
    const calls = mockTfs();
    const result = await service.create({ project: 'RSMP', title: 't', type: '用户情景' });

    if (!('missing' in result)) throw new Error('expected a gap report');
    expect(result.missing.map((field) => field.field)).toEqual([
      'System.Description',
      'Microsoft.VSTS.Common.AcceptanceCriteria',
      'Microsoft.VSTS.Common.ValueArea',
      'Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f',
      'Custom.90c20a2f-15c5-4a8b-bc5f-b2fb565171c5',
      'Custom.e90d429f-b36d-4fec-b12d-de71fb012c67',
      'Microsoft.VSTS.Scheduling.TargetDate',
    ]);
    // The 任务 workflow's fields are not this workflow's fields.
    const named = result.missing.map((field) => field.field);
    expect(named).not.toContain('Microsoft.VSTS.Common.Activity');
    expect(named).not.toContain('System.AreaPath');
    for (const field of result.missing) expect(field.hint).toBeTruthy();
    expect(calls.some((call) => call.write)).toBe(false);
  });

  it('posts the measured fields once the caller supplies them', async () => {
    const calls = mockTfs();
    const result = await service.create({
      acceptanceCriteria: '<div>验收口径</div>',
      description: '需求正文',
      keyModule: '否',
      priorityLevel: '1-高',
      project: 'RSMP',
      releaseVersion: '0',
      targetDate: '2026-12-31',
      title: 't',
      type: '用户情景',
      valueArea: '业务',
    });

    if (!('created' in result)) throw new Error('expected a created item');
    const value = (field: string) =>
      patch(calls).find((entry) => entry.path === `/fields/${field}`)?.value;
    expect(value('Microsoft.VSTS.Common.AcceptanceCriteria')).toBe('<div>验收口径</div>');
    expect(value('Microsoft.VSTS.Common.ValueArea')).toBe('业务');
    expect(value('Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f')).toBe('1-高');
    expect(value('Custom.90c20a2f-15c5-4a8b-bc5f-b2fb565171c5')).toBe('0');
    expect(value('Custom.e90d429f-b36d-4fec-b12d-de71fb012c67')).toBe('否');
    expect(value('Microsoft.VSTS.Scheduling.TargetDate')).toBe('2026-12-31T00:00:00.000Z');
  });
});

describe('TfsWorkItemCreateService.create – patch body', () => {
  const created = async () => {
    const calls = mockTfs();
    const result = await service.create({
      activity: '开发',
      description: '完成情景「1475545」的代码开发工作。',
      originalEstimate: 8,
      parentId: 1475545,
      project: 'RSMP',
      remainingWork: 8,
      title: 'OS245 流程合并加锁问题代码开发',
      type: '任务',
    });
    if (!('created' in result)) throw new Error('expected a created item');
    return { body: patch(calls), call: calls.at(-1)!, result: result.created };
  };

  it('posts a JSON Patch to the encoded type path with api-version 6.0', async () => {
    const { call } = await created();

    expect(call.path).toBe('/RSMP/_apis/wit/workitems/$%E4%BB%BB%E5%8A%A1');
    expect(call.query['api-version']).toBe('6.0');
    expect(call.write!.contentType).toBe('application/json-patch+json');
  });

  it('maps every caller field onto its /fields path', async () => {
    const { body } = await created();
    const paths = body.map((entry) => entry.path);

    for (const field of [
      'System.Title',
      'System.Description',
      'System.AssignedTo',
      'System.AreaPath',
      'System.IterationPath',
      'Microsoft.VSTS.Common.Activity',
      'Microsoft.VSTS.Scheduling.OriginalEstimate',
      'Microsoft.VSTS.Scheduling.RemainingWork',
      'Microsoft.VSTS.Scheduling.TargetDate',
    ])
      expect(paths).toContain(`/fields/${field}`);
    expect(paths).toContain('/relations/-');
    expect(body.every((entry) => entry.op === 'add')).toBe(true);
  });

  it('links the parent with Hierarchy-Reverse and the full work item URL', async () => {
    const { body } = await created();

    expect(body.at(-1)).toEqual({
      op: 'add',
      path: '/relations/-',
      value: {
        rel: 'System.LinkTypes.Hierarchy-Reverse',
        url: 'https://tfs.example.com/Collection/_apis/wit/workItems/1475545',
      },
    });
  });

  it('reports the created id, browser link and the exact submitted fields', async () => {
    const { result } = await created();

    expect(result.id).toBe(9001);
    expect(result.url).toBe('https://tfs.example.com/Collection/RSMP/_workitems/edit/9001');
    expect(result.submitted.map((field) => field.field)).toContain('System.Title');
    expect(result.submitted.at(-1)).toEqual({
      field: '/relations/-',
      value: {
        rel: 'System.LinkTypes.Hierarchy-Reverse',
        url: expect.stringContaining('/1475545'),
      },
    });
  });

  it('rejects a title that carries control characters without calling TFS', async () => {
    const calls = mockTfs();
    await expect(
      service.create({ project: 'RSMP', title: 'ok\u0000bad', type: '任务' }),
    ).rejects.toThrow('TFS_INVALID_INPUT');
    expect(calls).toHaveLength(0);
  });
});
