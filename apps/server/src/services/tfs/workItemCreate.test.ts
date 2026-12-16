// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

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

const field = (referenceName: string, name = referenceName, alwaysRequired = false) => ({
  alwaysRequired,
  name,
  referenceName,
});

const typePath = (project: string, type: string) =>
  `/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}`;

type MetadataResponse = unknown[] | Error | Record<string, unknown>;

const parentFields = {
  'Microsoft.VSTS.Scheduling.TargetDate': '2026-03-31T16:00:00.000Z',
  'System.AreaPath': 'Project\\平台',
  'System.AssignedTo': { displayName: '李超', uniqueName: 'TELLHOW\\lichao' },
  'System.IterationPath': 'Project\\迭代5-2026',
};

type Call = {
  path: string;
  query: Record<string, string | undefined>;
  write?: { body: string; contentType: string };
};

/**
 * Routes type metadata, parent details and the write. An unknown path or a
 * route shape the service should not use fails loudly instead of silently
 * returning an empty `value`.
 */
const mockTfs = ({
  parent = parentFields,
  types = {},
}: {
  parent?: Record<string, unknown> | null;
  types?: Record<string, MetadataResponse>;
} = {}) => {
  const calls: Call[] = [];
  vi.mocked(requestTfs).mockImplementation(
    async (_base, _credentials, path, query, _accept, write) => {
      calls.push({ path, query: query ?? {}, write });
      if (Object.prototype.hasOwnProperty.call(types, path)) {
        const result = types[path];
        if (result instanceof Error) throw result;
        return json(
          Array.isArray(result)
            ? { description: '', fields: result, name: decodeURIComponent(path.split('/').at(-1)!) }
            : result,
        );
      }
      if (path === '/_apis/wit/workitems')
        return json({ value: parent ? [{ fields: parent, id: 123 }] : [] });
      if (path.includes('/_apis/wit/workitems/$')) return json({ id: 9001, rev: 1 });
      throw new Error(`unexpected TFS path: ${path}`);
    },
  );
  return calls;
};

type CreateResult = Awaited<ReturnType<typeof service.create>>;

const missingOf = (result: CreateResult) => {
  if (!('missing' in result) || !result.missing) throw new Error('expected missing fields');
  return result.missing;
};

const createdOf = (result: CreateResult) => {
  if (!('created' in result) || !result.created) throw new Error('expected a created item');
  return result.created;
};

const writes = (calls: Call[]) => calls.filter((call) => call.write);
const patch = (calls: Call[]) => JSON.parse(writes(calls).at(-1)!.write!.body) as any[];

afterEach(() => vi.resetAllMocks());

describe('TfsWorkItemCreateService.create – metadata-driven required fields', () => {
  const types: Record<string, MetadataResponse> = {
    [typePath('Alpha', '用户情景')]: [
      field('System.Title', 'Title', true),
      field('Custom.AlphaStory', 'Alpha Story Field', true),
    ],
    [typePath('Beta', '用户情景')]: [
      field('System.Title', 'Title', true),
      field('System.Description', 'Description', true),
      field('Custom.BetaStory', 'Beta Story Field', true),
    ],
    [typePath('Alpha', 'Bug')]: [
      field('System.Title', 'Title', true),
      field('Custom.BugCheck', 'Bug Check', true),
    ],
  };

  it('reads the required fields of the same-named type from each project', async () => {
    const callsAlpha = mockTfs({ types });
    const alpha = missingOf(
      await service.create({ project: 'Alpha', title: 't', type: '用户情景' }),
    );

    expect(alpha.map((gap) => gap.field)).toEqual(['Custom.AlphaStory']);
    expect(alpha[0]).toMatchObject({
      field: 'Custom.AlphaStory',
      label: 'Alpha Story Field',
    });
    expect(alpha[0].hint).toBeTruthy();
    expect(writes(callsAlpha)).toHaveLength(0);
    expect(callsAlpha[0].path).toBe(typePath('Alpha', '用户情景'));

    const callsBeta = mockTfs({ types });
    const beta = missingOf(await service.create({ project: 'Beta', title: 't', type: '用户情景' }));

    expect(beta.map((gap) => gap.field)).toEqual(['System.Description', 'Custom.BetaStory']);
    expect(beta.map((gap) => gap.label)).toEqual(['Description', 'Beta Story Field']);
    expect(writes(callsBeta)).toHaveLength(0);
    expect(callsBeta[0].path).toBe(typePath('Beta', '用户情景'));
  });

  it('reads a different required set for a different type in the same project', async () => {
    const calls = mockTfs({ types });
    const missing = missingOf(await service.create({ project: 'Alpha', title: 't', type: 'Bug' }));

    expect(missing.map((gap) => gap.field)).toEqual(['Custom.BugCheck']);
    expect(writes(calls)).toHaveLength(0);
    expect(calls[0].path).toBe(typePath('Alpha', 'Bug'));
  });

  it('creates once every field the type metadata marks alwaysRequired is supplied', async () => {
    const calls = mockTfs({ types });
    const result = await service.create({
      fields: { 'Custom.AlphaStory': 'story value' },
      project: 'Alpha',
      title: 't',
      type: '用户情景',
    });

    expect(createdOf(result).id).toBe(9001);
    expect(writes(calls)).toHaveLength(1);
  });

  it('reads metadata before the write and never treats empty metadata as "no required fields"', async () => {
    const calls = mockTfs({ types: { [typePath('Alpha', '用户情景')]: [] } });

    await expect(
      service.create({ project: 'Alpha', title: 't', type: '用户情景' }),
    ).rejects.toThrow('TFS_METADATA_UNAVAILABLE');
    expect(writes(calls)).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe(typePath('Alpha', '用户情景'));
  });

  it('does not create when the metadata request fails', async () => {
    const calls = mockTfs({
      types: {
        [typePath('Alpha', '用户情景')]: new Error('TFS_REQUEST_FAILED (HTTP 500): metadata'),
      },
    });

    await expect(
      service.create({
        fields: { 'Custom.AlphaStory': 'story value' },
        project: 'Alpha',
        title: 't',
        type: '用户情景',
      }),
    ).rejects.toThrow('TFS_REQUEST_FAILED');
    expect(writes(calls)).toHaveLength(0);
  });

  it('does not create when the metadata response has no field list or is malformed', async () => {
    for (const response of [{}, { fields: [], name: 'Bug' }, { fields: 'invalid', name: 'Bug' }]) {
      const calls = mockTfs({ types: { [typePath('Alpha', 'Bug')]: response } });
      await expect(service.create({ project: 'Alpha', title: 't', type: 'Bug' })).rejects.toThrow();
      expect(writes(calls)).toHaveLength(0);
    }
  });
});

describe('TfsWorkItemCreateService.create – dynamic fields', () => {
  const metadata: MetadataResponse = [
    field('System.Title', 'Title', true),
    field('System.Id', 'ID', true),
    field('System.State', 'State', true),
    field('System.WorkItemType', 'Work Item Type', true),
    field('System.Description', 'Description'),
    field('Custom.Flag', 'Feature Flag'),
    field('Custom.Count', 'Story Count'),
    field('Custom.Level', 'Priority Level'),
  ];
  const types = { [typePath('Alpha', 'Story')]: metadata };

  it('submits arbitrary custom fields by referenceName and preserves false and zero', async () => {
    const calls = mockTfs({ types });
    const result = await service.create({
      fields: {
        'Custom.Count': 0,
        'Custom.Flag': false,
        'Custom.Level': '1-高',
        'System.Description': '<p>正文</p>',
      },
      project: 'Alpha',
      title: '动态字段',
      type: 'Story',
    });

    expect(createdOf(result).submitted).toEqual(
      expect.arrayContaining([
        { field: 'System.Title', value: '动态字段' },
        { field: 'System.Description', value: '<p>正文</p>' },
        { field: 'Custom.Flag', value: false },
        { field: 'Custom.Count', value: 0 },
        { field: 'Custom.Level', value: '1-高' },
      ]),
    );
    const body = patch(calls);
    expect(body).toEqual(
      expect.arrayContaining([
        { op: 'add', path: '/fields/System.Title', value: '动态字段' },
        { op: 'add', path: '/fields/System.Description', value: '<p>正文</p>' },
        { op: 'add', path: '/fields/Custom.Flag', value: false },
        { op: 'add', path: '/fields/Custom.Count', value: 0 },
        { op: 'add', path: '/fields/Custom.Level', value: '1-高' },
      ]),
    );
    // Every path is built from a validated referenceName, never a raw JSON Pointer.
    expect(
      body.every(
        (entry) => entry.path === '/relations/-' || /^\/fields\/[A-Za-z][\w.-]*$/.test(entry.path),
      ),
    ).toBe(true);
  });

  it('does not demand or submit the server-managed fields the metadata marks required', async () => {
    const calls = mockTfs({ types });
    const result = await service.create({ project: 'Alpha', title: 't', type: 'Story' });

    expect(createdOf(result).id).toBe(9001);
    expect(patch(calls).map((entry) => entry.path)).toEqual(['/fields/System.Title']);
  });

  it.each([
    ['System.Title', 'x'],
    ['System.Id', 123],
    ['System.WorkItemType', 'Story'],
    ['System.State', 'Active'],
    ['Custom.Unknown', 'x'],
    ['Custom.Flag/../relations', 'x'],
    ['../../relations/-', 'x'],
    ['__proto__', 'x'],
    ['constructor', 'x'],
  ])('rejects %s without writing anything', async (referenceName, value) => {
    const calls = mockTfs({ types });
    const fields = structuredClone({ [referenceName]: value }) as Record<string, unknown>;

    await expect(
      service.create({ fields, project: 'Alpha', title: 't', type: 'Story' }),
    ).rejects.toThrow('TFS_INVALID_INPUT');
    expect(writes(calls)).toHaveLength(0);
  });

  it('rejects values that are not JSON scalars or are not finite', async () => {
    for (const fields of [
      { 'Custom.Flag': { nested: true } },
      { 'Custom.Flag': ['x'] },
      { 'Custom.Count': Number.NaN },
      { 'Custom.Count': Number.POSITIVE_INFINITY },
      'not-an-object',
      ['Custom.Flag'],
    ]) {
      const calls = mockTfs({ types });
      await expect(
        service.create({
          fields: fields as unknown as Record<string, unknown>,
          project: 'Alpha',
          title: 't',
          type: 'Story',
        }),
      ).rejects.toThrow('TFS_INVALID_INPUT');
      expect(writes(calls)).toHaveLength(0);
    }
  });

  it('treats an empty required value as missing and submits nothing', async () => {
    const calls = mockTfs({
      types: {
        [typePath('Alpha', 'Story')]: [
          field('System.Title', 'Title', true),
          field('Custom.RequiredText', 'Required Text', true),
        ],
      },
    });
    const missing = missingOf(
      await service.create({
        fields: { 'Custom.RequiredText': '   ' },
        project: 'Alpha',
        title: 't',
        type: 'Story',
      }),
    );

    expect(missing.map((gap) => gap.field)).toEqual(['Custom.RequiredText']);
    expect(writes(calls)).toHaveLength(0);
  });
});

describe('TfsWorkItemCreateService.create – inheritance', () => {
  const inheritedFields = [
    field('System.Title', 'Title', true),
    field('System.AreaPath', 'Area Path'),
    field('System.IterationPath', 'Iteration Path'),
    field('System.AssignedTo', 'Assigned To'),
    field('Microsoft.VSTS.Scheduling.TargetDate', 'Target Date'),
    field('System.Description', 'Description', true),
    field('Microsoft.VSTS.Common.Activity', 'Activity', true),
    field('Microsoft.VSTS.Scheduling.OriginalEstimate', 'Original Estimate'),
    field('Microsoft.VSTS.Scheduling.RemainingWork', 'Remaining Work'),
  ];
  const types = { [typePath('Project', '任务')]: inheritedFields };

  const createWithParent = () =>
    service.create({
      fields: {
        'Microsoft.VSTS.Common.Activity': '开发',
        'Microsoft.VSTS.Scheduling.OriginalEstimate': 8,
        'Microsoft.VSTS.Scheduling.RemainingWork': 8,
        'System.Description': '完成工作项 123 的代码开发工作。',
      },
      parentId: 123,
      project: 'Project',
      title: 'OS245 流程合并加锁问题代码开发',
      type: '任务',
    });

  it('inherits the four parent fields when the caller leaves them unset', async () => {
    const calls = mockTfs({ types });
    const result = createdOf(await createWithParent());

    expect(result.inherited).toEqual([
      'Microsoft.VSTS.Scheduling.TargetDate',
      'System.AreaPath',
      'System.AssignedTo',
      'System.IterationPath',
    ]);
    const body = patch(calls);
    const value = (name: string) => body.find((entry) => entry.path === `/fields/${name}`)?.value;
    expect(value('System.AreaPath')).toBe('Project\\平台');
    expect(value('System.IterationPath')).toBe('Project\\迭代5-2026');
    expect(value('System.AssignedTo')).toBe('李超 <TELLHOW\\lichao>');
    expect(value('Microsoft.VSTS.Scheduling.TargetDate')).toBe('2026-03-31T16:00:00.000Z');
  });

  it('keeps caller-supplied values instead of overwriting them from the parent', async () => {
    const calls = mockTfs({ types });
    const result = createdOf(
      await service.create({
        fields: {
          'Microsoft.VSTS.Common.Activity': '开发',
          'Microsoft.VSTS.Scheduling.TargetDate': '2026-06-30T00:00:00.000Z',
          'System.AreaPath': 'Project\\其他',
          'System.AssignedTo': '王五',
          'System.Description': 'd',
          'System.IterationPath': 'Project\\迭代6-2026',
        },
        parentId: 123,
        project: 'Project',
        title: 't',
        type: '任务',
      }),
    );

    expect(result.inherited).toEqual([]);
    const value = (name: string) =>
      patch(calls).find((entry) => entry.path === `/fields/${name}`)?.value;
    expect(value('System.AreaPath')).toBe('Project\\其他');
    expect(value('System.AssignedTo')).toBe('王五');
    expect(value('System.IterationPath')).toBe('Project\\迭代6-2026');
    expect(value('Microsoft.VSTS.Scheduling.TargetDate')).toBe('2026-06-30T00:00:00.000Z');
  });

  it('only inherits fields the target type metadata defines', async () => {
    const calls = mockTfs({
      types: {
        [typePath('Project', '任务')]: [
          field('System.Title', 'Title', true),
          field('System.AreaPath', 'Area Path'),
          field('System.Description', 'Description', true),
        ],
      },
    });
    const result = createdOf(
      await service.create({
        fields: { 'System.Description': 'd' },
        parentId: 123,
        project: 'Project',
        title: 't',
        type: '任务',
      }),
    );

    expect(result.inherited).toEqual(['System.AreaPath']);
    const paths = patch(calls).map((entry) => entry.path);
    expect(paths).toContain('/fields/System.AreaPath');
    expect(paths).not.toContain('/fields/System.IterationPath');
    expect(paths).not.toContain('/fields/System.AssignedTo');
    expect(paths).not.toContain('/fields/Microsoft.VSTS.Scheduling.TargetDate');
  });

  it('reports the gaps a parent cannot fill and submits nothing', async () => {
    const calls = mockTfs({
      parent: { 'System.AssignedTo': '王五', 'System.IterationPath': 'Project\\迭代5' },
      types: {
        [typePath('Project', '任务')]: [
          field('System.Title', 'Title', true),
          field('System.AssignedTo', 'Assigned To', true),
          field('System.IterationPath', 'Iteration Path', true),
          field('System.AreaPath', 'Area Path', true),
          field('System.Description', 'Description', true),
          field('Microsoft.VSTS.Common.Activity', 'Activity', true),
        ],
      },
    });
    const missing = missingOf(
      await service.create({ parentId: 123, project: 'Project', title: 't', type: '任务' }),
    );

    expect(missing.map((gap) => gap.field)).toEqual([
      'System.AreaPath',
      'System.Description',
      'Microsoft.VSTS.Common.Activity',
    ]);
    expect(writes(calls)).toHaveLength(0);
  });

  it('cannot inherit from a parent that does not exist', async () => {
    const calls = mockTfs({ parent: null, types });
    await expect(
      service.create({ parentId: 404, project: 'Project', title: 't', type: '任务' }),
    ).rejects.toThrow('TFS_NOT_FOUND');
    expect(writes(calls)).toHaveLength(0);
  });

  it('inherits nothing and adds no relation when no parent is given', async () => {
    const calls = mockTfs({ types });
    const result = createdOf(
      await service.create({
        fields: {
          'Microsoft.VSTS.Common.Activity': '开发',
          'System.Description': 'd',
        },
        project: 'Project',
        title: 't',
        type: '任务',
      }),
    );

    expect(result.inherited).toEqual([]);
    expect(calls.some((call) => call.path === '/_apis/wit/workitems')).toBe(false);
    expect(patch(calls).some((entry) => entry.path === '/relations/-')).toBe(false);
  });
});

describe('TfsWorkItemCreateService.create – patch body', () => {
  const types = {
    [typePath('Project', '任务')]: [
      field('System.Title', 'Title', true),
      field('System.AreaPath', 'Area Path'),
      field('System.IterationPath', 'Iteration Path'),
      field('System.AssignedTo', 'Assigned To'),
      field('Microsoft.VSTS.Scheduling.TargetDate', 'Target Date'),
      field('System.Description', 'Description', true),
      field('Microsoft.VSTS.Common.Activity', 'Activity', true),
      field('Microsoft.VSTS.Scheduling.OriginalEstimate', 'Original Estimate'),
      field('Microsoft.VSTS.Scheduling.RemainingWork', 'Remaining Work'),
    ],
  };

  const created = async () => {
    const calls = mockTfs({ types });
    const result = createdOf(
      await service.create({
        fields: {
          'Microsoft.VSTS.Common.Activity': '开发',
          'Microsoft.VSTS.Scheduling.OriginalEstimate': 8,
          'Microsoft.VSTS.Scheduling.RemainingWork': 8,
          'System.Description': '完成工作项 123 的代码开发工作。',
        },
        parentId: 123,
        project: 'Project',
        title: 'OS245 流程合并加锁问题代码开发',
        type: '任务',
      }),
    );
    return { body: patch(calls), call: writes(calls)[0], result };
  };

  it('posts one JSON Patch to the encoded type path with api-version 6.0', async () => {
    const { call } = await created();

    expect(call.path).toBe('/Project/_apis/wit/workitems/$%E4%BB%BB%E5%8A%A1');
    expect(call.query['api-version']).toBe('6.0');
    expect(call.write!.contentType).toBe('application/json-patch+json');
  });

  it('maps every submitted field onto its /fields path', async () => {
    const { body } = await created();
    const paths = body.map((entry) => entry.path);

    for (const name of [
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
      expect(paths).toContain(`/fields/${name}`);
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
        url: 'https://tfs.example.com/Collection/_apis/wit/workItems/123',
      },
    });
  });

  it('reports the created id, browser link and the exact submitted fields', async () => {
    const { result } = await created();

    expect(result.id).toBe(9001);
    expect(result.url).toBe('https://tfs.example.com/Collection/Project/_workitems/edit/9001');
    expect(result.submitted.map((item) => item.field)).toContain('System.Title');
    expect(result.submitted.at(-1)).toEqual({
      field: '/relations/-',
      value: {
        rel: 'System.LinkTypes.Hierarchy-Reverse',
        url: expect.stringContaining('/123'),
      },
    });
  });

  it('rejects a title that carries control characters without calling TFS', async () => {
    const calls = mockTfs({ types });
    await expect(
      service.create({ project: 'Project', title: 'ok\u0000bad', type: '任务' }),
    ).rejects.toThrow('TFS_INVALID_INPUT');
    expect(calls).toHaveLength(0);
  });
});
