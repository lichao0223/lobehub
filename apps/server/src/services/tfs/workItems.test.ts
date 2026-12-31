// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TfsClient } from './client';
import { requestTfs } from './transport';
import { TfsWorkItemsService } from './workItems';

vi.mock('./transport', () => ({ requestTfs: vi.fn() }));

const service = new TfsWorkItemsService(
  new TfsClient('https://tfs.example.com/Collection', {
    authType: 'pat',
    secret: 'test-only-token',
    username: '',
  }),
);
const json = (data: unknown) => ({ body: Buffer.from(JSON.stringify(data)) });
const wiqlCalls: Record<string, string | undefined>[] = [];
const detailCalls: string[] = [];
const fieldCalls: string[] = [];

/** One stub routes the WIQL query to `ids` and every details read to `details`. */
const mockTfs = (ids: number[], details: Record<number, Record<string, unknown>> = {}) => {
  vi.mocked(requestTfs).mockImplementation(
    async (_base, _credentials, path, query, _accept, write) => {
      if (path === '/_apis/wit/wiql') {
        // The query travels as a JSON body: this collection answers 405 to the GET form.
        wiqlCalls.push({ ...query, wiql: JSON.parse(write!.body).query });
        return json({ workItems: ids.map((id) => ({ id })) });
      }
      const requested = (query!.ids as string).split(',');
      detailCalls.push(query!.ids as string);
      fieldCalls.push(query!.fields as string);
      return json({
        value: requested.map((id) => ({ fields: details[Number(id)] ?? {}, id: Number(id) })),
      });
    },
  );
};

beforeEach(() => {
  wiqlCalls.length = 0;
  detailCalls.length = 0;
  fieldCalls.length = 0;
});
afterEach(() => vi.resetAllMocks());

describe('TfsWorkItemsService.myOpenItems', () => {
  it('queries @Me with the default excluded states and asks for one row past the page', async () => {
    mockTfs([7], { 7: { 'System.State': 'Active', 'System.Title': '修复登录' } });
    const result = await service.myOpenItems({ project: 'Demand' });

    const query = wiqlCalls[0];
    expect(query!.wiql).toContain("[System.TeamProject] = 'Demand'");
    expect(query!.wiql).toContain('[System.AssignedTo] = @Me');
    expect(query!.wiql).toContain('[System.State] NOT IN');
    for (const state of [
      '已关闭',
      '关闭',
      '已完成',
      '已取消',
      '已移除',
      '已拒绝',
      'Closed',
      'Done',
    ])
      expect(query!.wiql).toContain(`'${state}'`);
    expect(query!.wiql).toContain('ORDER BY [System.ChangedDate] DESC');
    expect(query!.wiql).toMatch(/^SELECT /);
    expect(query!.$top).toBe('201');
    expect(result).toEqual({
      items: [{ fields: { 'System.State': 'Active', 'System.Title': '修复登录' }, id: 7 }],
      total: 1,
      truncated: false,
    });
  });

  it('marks the result truncated when more rows match than the page size', async () => {
    mockTfs(Array.from({ length: 201 }, (_, index) => index + 1));
    const result = await service.myOpenItems({ project: 'Demand', top: 200 });

    expect(result.items).toHaveLength(200);
    expect(result.total).toBe(200);
    expect(result.truncated).toBe(true);
    expect(detailCalls).toHaveLength(2);
    expect(detailCalls.every((call) => call.split(',').length === 100)).toBe(true);
  });

  it('caps `top` at 1000 and defaults to 200', async () => {
    mockTfs([]);
    await service.myOpenItems({ project: 'Demand', top: 5000 });
    expect(wiqlCalls[0].$top).toBe('1001');
    await service.myOpenItems({ project: 'Demand' });
    expect(wiqlCalls[1].$top).toBe('201');
  });

  it('rejects a project name that is a path traversal', async () => {
    mockTfs([]);
    await expect(service.myOpenItems({ project: '..' })).rejects.toThrow();
    expect(requestTfs).not.toHaveBeenCalled();
  });
});

describe('TfsWorkItemsService.query', () => {
  it('maps structured filters to WIQL with escaped literals and a whitelisted ORDER BY', async () => {
    mockTfs([]);
    await service.query({
      assignedTo: "O'Brien",
      changedSince: '2026-11-01',
      iteration: 'Demand\\Sprint 1',
      orderBy: 'priority',
      project: 'Demand',
      states: ['Active', 'New'],
      types: ['Task'],
      top: 50,
    });

    const { wiql, $top } = wiqlCalls[0];
    expect(wiql).toContain("[System.AssignedTo] = 'O''Brien'");
    expect(wiql).toContain("[System.State] IN ('Active', 'New')");
    expect(wiql).toContain("[System.WorkItemType] IN ('Task')");
    expect(wiql).toContain("[System.ChangedDate] >= '2026-11-01'");
    expect(wiql).toContain("[System.IterationPath] UNDER 'Demand\\Sprint 1'");
    expect(wiql).toContain('ORDER BY [Microsoft.VSTS.Common.Priority] ASC');
    expect($top).toBe('51');
  });

  it('keeps @Me as a keyword instead of quoting it', async () => {
    mockTfs([]);
    await service.query({ assignedTo: '@Me' });
    expect(wiqlCalls[0].wiql).toContain('[System.AssignedTo] = @Me');
  });

  it('rejects an unparsable changedSince date without calling TFS', async () => {
    mockTfs([]);
    await expect(service.query({ changedSince: 'last week' })).rejects.toThrow('TFS_INVALID_QUERY');
    expect(requestTfs).not.toHaveBeenCalled();
  });

  it('maps the target-date and closed-date ranges to WIQL after changedSince, with To as the next day', async () => {
    mockTfs([]);
    await service.query({
      changedSince: '2026-11-01',
      closedDateFrom: '2026-12-01',
      closedDateTo: '2026-12-31',
      targetDateFrom: '2026-12-01',
      targetDateTo: '2026-12-31',
    });

    expect(wiqlCalls[0].wiql).toBe(
      'SELECT [System.Id] FROM WorkItems WHERE ' +
        "[System.ChangedDate] >= '2026-11-01' AND " +
        "[Microsoft.VSTS.Scheduling.TargetDate] >= '2026-12-01' AND " +
        "[Microsoft.VSTS.Scheduling.TargetDate] < '2027-01-01' AND " +
        "[Microsoft.VSTS.Common.ClosedDate] >= '2026-12-01' AND " +
        "[Microsoft.VSTS.Common.ClosedDate] < '2027-01-01'",
    );
  });

  it('rolls a month-end To over in UTC', async () => {
    mockTfs([]);
    await service.query({ closedDateTo: '2026-12-31', targetDateTo: '2026-02-28' });
    expect(wiqlCalls[0].wiql).toContain("[Microsoft.VSTS.Scheduling.TargetDate] < '2026-03-01'");
    expect(wiqlCalls[0].wiql).toContain("[Microsoft.VSTS.Common.ClosedDate] < '2027-01-01'");
  });

  it.each(['2026-02-30', '2026-13-01', '2026-12-01T00:00:00', '2026/12/01', 'last week'])(
    'rejects the invalid date %s on every date filter without calling TFS',
    async (value) => {
      mockTfs([]);
      for (const key of ['targetDateFrom', 'targetDateTo', 'closedDateFrom', 'closedDateTo'])
        await expect(service.query({ [key]: value })).rejects.toThrow('TFS_INVALID_QUERY');
      expect(requestTfs).not.toHaveBeenCalled();
    },
  );

  // Past 2048 characters in the query string this collection's IIS answers with an HTML
  // 404 page: 200 seven-digit ids plus the field list encode to ~2.2 KB.
  it('keeps every details request URL under the 2048-character limit', async () => {
    mockTfs(Array.from({ length: 200 }, (_, index) => 1700000 + index));
    await service.query({ top: 200 });

    expect(detailCalls).toHaveLength(2);
    for (const [index, ids] of detailCalls.entries()) {
      const url = new URL('https://tfs.example.com/DefaultCollection/_apis/wit/workitems');
      url.searchParams.set('api-version', '6.0');
      url.searchParams.set('fields', fieldCalls[index]);
      url.searchParams.set('ids', ids);
      expect(url.href.length).toBeLessThan(2048);
    }
  });
});

describe('TfsWorkItemsService.get', () => {
  it('normalizes identity objects, identity strings and dates to ISO strings', async () => {
    mockTfs([1, 2], {
      1: {
        'System.AssignedTo': { displayName: '张三', id: 'guid', uniqueName: 'DOMAIN\\zhangsan' },
        'System.ChangedDate': '2026-12-01T02:03:04.567+08:00',
        'System.State': 'Active',
      },
      2: {
        'System.AssignedTo': 'DOMAIN\\lisi',
        'System.ChangedDate': 'not-a-date',
      },
    });
    const { items } = await service.get([1, 2]);

    expect(items[0].fields).toEqual({
      'System.AssignedTo': { displayName: '张三', uniqueName: 'DOMAIN\\zhangsan' },
      'System.ChangedDate': '2026-11-30T18:03:04.567Z',
      'System.State': 'Active',
    });
    expect(items[1].fields).toEqual({
      'System.AssignedTo': { displayName: 'DOMAIN\\lisi', uniqueName: 'DOMAIN\\lisi' },
      'System.ChangedDate': 'not-a-date',
    });
  });

  it('asks for the target date, closed date and effort fields by default', async () => {
    mockTfs([1], { 1: { 'System.Title': 't' } });
    await service.get([1]);

    for (const field of [
      'Microsoft.VSTS.Scheduling.TargetDate',
      'Microsoft.VSTS.Common.ClosedDate',
      'Microsoft.VSTS.Scheduling.CompletedWork',
      'Microsoft.VSTS.Scheduling.OriginalEstimate',
      'Microsoft.VSTS.Scheduling.RemainingWork',
      'Microsoft.VSTS.Scheduling.StoryPoints',
      'Microsoft.VSTS.Scheduling.Effort',
    ])
      expect(fieldCalls[0].split(',')).toContain(field);
  });

  it('reads details in batches of at most 100 unique ids', async () => {
    mockTfs([]);
    const ids = [...Array.from({ length: 250 }, (_, index) => index + 1), 1, 0, -3];
    const result = await service.get(ids);

    expect(detailCalls).toHaveLength(3);
    expect(detailCalls[0].split(',')).toHaveLength(100);
    expect(detailCalls[0].split(',')[0]).toBe('1');
    expect(detailCalls[2].split(',')).toHaveLength(50);
    expect(result.total).toBe(250);
  });

  it('drops rows that carry no fields', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({ value: [{ fields: { 'System.State': 'New' }, id: 1 }, { id: 2 }] }),
    );
    const result = await service.get([1, 2]);
    expect(result.items.map((item) => item.id)).toEqual([1]);
  });

  it('caps a huge id list at 1000 and reports it as truncated', async () => {
    mockTfs([]);
    const result = await service.get(Array.from({ length: 1200 }, (_, index) => index + 1));

    expect(detailCalls).toHaveLength(10);
    expect(detailCalls.reduce((sum, call) => sum + call.split(',').length, 0)).toBe(1000);
    expect(result.truncated).toBe(true);
  });

  it('refuses WIQL literals with control characters', async () => {
    mockTfs([]);
    await expect(service.query({ states: ['Active\nFROM WorkItems'] })).rejects.toThrow(
      'TFS_INVALID_QUERY',
    );
    expect(requestTfs).not.toHaveBeenCalled();
  });
});

describe('TfsWorkItemsService.types', () => {
  it('lists work item type names with descriptions', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({ value: [{ description: '普通任务', name: '任务' }, { name: 'Bug' }] }),
    );
    await expect(service.types('Demand')).resolves.toEqual({
      items: [
        { description: '普通任务', name: '任务' },
        { description: '', name: 'Bug' },
      ],
      total: 2,
      truncated: false,
    });
    expect(vi.mocked(requestTfs).mock.calls[0][2]).toBe('/Demand/_apis/wit/workitemtypes');
  });

  it('reads one type field metadata when a type is given', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        description: '用户情景描述',
        fieldInstances: [],
        fields: [
          { alwaysRequired: true, helpText: '标题', name: '标题', referenceName: 'System.Title' },
          { alwaysRequired: false, name: '自定义字段', referenceName: 'Custom.Flag' },
        ],
        name: '用户情景',
      }),
    );

    const result = await service.types('Contoso', '用户情景');

    expect(result).toEqual({
      items: [
        {
          description: '用户情景描述',
          fields: [
            {
              alwaysRequired: true,
              helpText: '标题',
              name: '标题',
              referenceName: 'System.Title',
            },
            { alwaysRequired: false, name: '自定义字段', referenceName: 'Custom.Flag' },
          ],
          name: '用户情景',
        },
      ],
      total: 1,
      truncated: false,
    });
    expect(vi.mocked(requestTfs).mock.calls[0][2]).toBe(
      `/Contoso/_apis/wit/workitemtypes/${encodeURIComponent('用户情景')}`,
    );
  });

  it('falls back to fieldInstances and keeps one row per referenceName', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        fieldInstances: [
          {
            alwaysRequired: true,
            helpText: 'Owner',
            name: 'Assigned To',
            referenceName: 'System.AssignedTo',
          },
          { alwaysRequired: false, name: 'Assigned To', referenceName: 'System.AssignedTo' },
          { name: 'Flag' },
          { referenceName: 'Custom.Flag' },
        ],
        name: 'Bug',
      }),
    );

    const result = await service.types('Contoso', 'Bug');

    expect(result.items[0]).toMatchObject({
      description: '',
      name: 'Bug',
    });
    expect(result.items[0].fields).toEqual([
      {
        alwaysRequired: true,
        helpText: 'Owner',
        name: 'Assigned To',
        referenceName: 'System.AssignedTo',
      },
      { alwaysRequired: false, name: 'Custom.Flag', referenceName: 'Custom.Flag' },
    ]);
  });

  it('fails when the type definition carries no field metadata', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json({ fieldInstances: [], fields: [], name: 'Bug' }));

    await expect(service.types('Contoso', 'Bug')).rejects.toThrow('TFS_METADATA_UNAVAILABLE');
  });

  it('keeps the single fast request and parses the declared defaults from the type fields', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        fields: [
          {
            alwaysRequired: true,
            defaultValue: '新建',
            name: '状态',
            referenceName: 'System.State',
          },
          {
            alwaysRequired: true,
            defaultValue: null,
            name: '说明',
            referenceName: 'System.Description',
          },
          {
            allowedValues: [],
            alwaysRequired: false,
            name: '空选项',
            referenceName: 'Custom.Empty',
          },
        ],
        name: '用户情景',
      }),
    );

    const result = await service.types('Contoso', '用户情景');

    expect(result.items[0].fields).toEqual([
      { alwaysRequired: true, defaultValue: '新建', name: '状态', referenceName: 'System.State' },
      { alwaysRequired: true, name: '说明', referenceName: 'System.Description' },
      { alwaysRequired: false, name: '空选项', referenceName: 'Custom.Empty' },
    ]);
    // The fast path never pays the seconds-long `$expand=allowedValues` read.
    expect(vi.mocked(requestTfs)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requestTfs).mock.calls[0][2]).toBe(
      `/Contoso/_apis/wit/workitemtypes/${encodeURIComponent('用户情景')}`,
    );
    expect(vi.mocked(requestTfs).mock.calls[0][3]).not.toHaveProperty('$expand');
  });
});

describe('TfsWorkItemsService.fieldChoices', () => {
  it('asks for the expanded picklists once and only returns the requested fields', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        value: [
          {
            allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
            alwaysRequired: true,
            defaultValue: null,
            name: '优先级别',
            referenceName: 'Custom.Prio',
          },
          {
            allowedValues: ['产品规划', '项目可研范围内', '项目可研范围外'],
            alwaysRequired: true,
            defaultValue: '产品规划',
            name: '需求来源',
            referenceName: 'Custom.Source',
          },
          {
            allowedValues: ['否', '是'],
            alwaysRequired: false,
            name: '是否已自测',
            referenceName: 'Custom.Self',
          },
        ],
      }),
    );

    const choices = await service.fieldChoices('RSMP', '用户情景', [
      'Custom.Prio',
      'Custom.Source',
    ]);

    expect(choices).toEqual([
      { allowedValues: ['0-紧急', '1-高', '2-中', '3-低'], referenceName: 'Custom.Prio' },
      {
        allowedValues: ['产品规划', '项目可研范围内', '项目可研范围外'],
        defaultValue: '产品规划',
        referenceName: 'Custom.Source',
      },
    ]);
    expect(vi.mocked(requestTfs)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requestTfs).mock.calls[0][2]).toBe(
      `/RSMP/_apis/wit/workitemtypes/${encodeURIComponent('用户情景')}/fields`,
    );
    expect(vi.mocked(requestTfs).mock.calls[0][3]).toMatchObject({ $expand: 'allowedValues' });
  });

  it('does not call TFS when no referenceName was requested', async () => {
    await expect(service.fieldChoices('RSMP', '用户情景', [])).resolves.toEqual([]);
    expect(requestTfs).not.toHaveBeenCalled();
  });
});

describe('TfsWorkItemsService.resources', () => {
  it('filters the project on User Story and Bug types and asks for the resource fields', async () => {
    mockTfs([11], {
      11: {
        'System.Title': '登录',
        'System.Description': '<p>正文</p>',
        'System.WorkItemType': 'Bug',
      },
    });
    const result = await service.resources({ project: 'Contoso', top: 20 });

    const { wiql, $top } = wiqlCalls[0];
    expect(wiql).toContain("[System.TeamProject] = 'Contoso'");
    expect(wiql).toContain("[System.WorkItemType] IN ('用户情景', 'User Story', 'Bug')");
    expect(wiql).toContain('ORDER BY [System.ChangedDate] DESC');
    expect($top).toBe('21');
    expect(detailCalls[0]).toBe('11');
    expect(fieldCalls[0]).toContain('System.Description');
    expect(fieldCalls[0]).toContain('System.WorkItemType');
    expect(result.items[0].fields['System.Description']).toBe('<p>正文</p>');
    expect(result.items[0].fields['System.WorkItemType']).toBe('Bug');
  });

  it('lists only the stories assigned to me and still open', async () => {
    mockTfs([]);
    await service.resources({ project: 'Contoso' });

    const { wiql } = wiqlCalls[0];
    expect(wiql).toContain('[System.AssignedTo] = @Me');
    expect(wiql).toContain("[System.State] IN ('新建', '活动', 'New', 'Active')");
    // A resolved story must not come back: the picker is for work in progress.
    expect(wiql).not.toContain('已关闭');
    expect(wiql).not.toContain('Closed');
  });

  it('asks for the acceptance criteria next to the description', async () => {
    mockTfs([12], { 12: { 'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>可登录</p>' } });
    const result = await service.resources({ project: 'Contoso' });

    expect(fieldCalls[0]).toContain('Microsoft.VSTS.Common.AcceptanceCriteria');
    expect(result.items[0].fields['Microsoft.VSTS.Common.AcceptanceCriteria']).toBe(
      '<p>可登录</p>',
    );
  });

  it('narrows by title or ID when searching', async () => {
    mockTfs([]);
    await service.resources({ project: 'Contoso', search: '登录' });
    expect(wiqlCalls[0].wiql).toContain("([System.Title] CONTAINS '登录' OR [System.Id] = 0)");

    await service.resources({ project: 'Contoso', search: '1767579' });
    expect(wiqlCalls[1].wiql).toContain('[System.Id] = 1767579');
  });

  it('pages below the $top this collection answers 404 above', async () => {
    mockTfs([]);
    await service.resources({ project: 'Contoso' });
    expect(Number(wiqlCalls[0].$top)).toBeLessThanOrEqual(180);
  });

  it('rejects a project that is a path traversal without calling TFS', async () => {
    mockTfs([]);
    await expect(service.resources({ project: '..' })).rejects.toThrow();
    expect(requestTfs).not.toHaveBeenCalled();
  });
});

describe('TfsWorkItemsService.attachments', () => {
  it('returns the AttachedFile relations with their original names', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        value: [
          {
            relations: [
              {
                attributes: { name: '需求说明.docx' },
                rel: 'AttachedFile',
                url: 'https://tfs.example.com/Collection/_apis/wit/attachments/guid-1?fileName=需求说明.docx',
              },
              {
                rel: 'System.LinkTypes.Hierarchy-Reverse',
                url: 'https://tfs.example.com/Collection/_apis/wit/workItems/1',
              },
            ],
          },
        ],
      }),
    );

    const result = await service.attachments(1632756);

    expect(result.items).toEqual([
      {
        name: '需求说明.docx',
        url: 'https://tfs.example.com/Collection/_apis/wit/attachments/guid-1?fileName=需求说明.docx',
      },
    ]);
    expect(result.images).toEqual([]);
    expect(vi.mocked(requestTfs).mock.calls[0][3]).toMatchObject({
      $expand: 'relations',
      ids: '1632756',
    });
  });

  it('collects the images pasted into the description, which no relation mentions', async () => {
    const shot = '/91b/_apis/wit/attachments/aaa?fileName=image.png';
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        value: [
          {
            // The real #1761360 shape: three screenshots, zero AttachedFile relations.
            fields: {
              'Microsoft.VSTS.Common.AcceptanceCriteria':
                '<div><img src="data:image/png;base64,iVBORw0KGgo="></div>',
              'System.Description': `<article><img src="${shot}" alt="图像"></article>
                <article><img src="cid:signature-0x42"></article>`,
            },
          },
        ],
      }),
    );

    const result = await service.attachments(1761360);

    // Relative path kept as written (the client resolves it against the collection);
    // `cid:` is not an image this build can fetch.
    expect(result.images).toEqual([shot, 'data:image/png;base64,iVBORw0KGgo=']);
    // No `fields`: this collection rejects that combination with `$expand=relations`.
    expect(vi.mocked(requestTfs).mock.calls[0][3]).not.toHaveProperty('fields');
  });

  it('lists one picture once when the same src appears twice', async () => {
    const shot =
      'https://tfs.example.com/Collection/91b/_apis/wit/attachments/aaa?fileName=image.png';
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        value: [
          {
            fields: {
              'Microsoft.VSTS.Common.AcceptanceCriteria': `<img src="${shot}">`,
              'System.Description': `<img src="${shot}"><img src="${shot}">`,
            },
          },
        ],
      }),
    );

    await expect(service.attachments(1)).resolves.toMatchObject({ images: [shot] });
  });

  it('returns an empty list for a story without attachments', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json({ value: [{}] }));
    await expect(service.attachments(1)).resolves.toEqual({
      images: [],
      items: [],
      total: 0,
      truncated: false,
    });
  });
});

describe('TfsWorkItemsService.iterations', () => {
  const node = (
    name: string,
    extra: Record<string, unknown> = {},
    children?: Record<string, unknown>[],
  ) => ({ name, ...extra, ...(children && { children }) });
  const tree = {
    children: [
      node('迭代25-2026', {
        attributes: {
          finishDate: '2027-01-01T00:00:00Z',
          startDate: '2026-12-21T00:00:00Z',
        },
        hasChildren: false,
      }),
      node('迭代24-2026', {
        attributes: {
          finishDate: '2026-12-18T00:00:00Z',
          startDate: '2026-12-07T00:00:00Z',
        },
        hasChildren: false,
      }),
      node('迭代26-2026', {
        attributes: {
          finishDate: '2027-01-15T00:00:00Z',
          startDate: '2027-01-04T00:00:00Z',
        },
        hasChildren: false,
      }),
    ],
    hasChildren: true,
    name: 'RSMP',
    path: '\\RSMP\\迭代',
    structureType: 'iteration',
  };
  const now = new Date('2026-12-23T10:00:00Z');

  it('reads the iteration tree at depth 10 and flattens it to work item paths', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json(tree));

    const result = await service.iterations('RSMP', now);

    const call = vi.mocked(requestTfs).mock.calls[0];
    expect(call[2]).toBe('/RSMP/_apis/wit/classificationnodes/Iterations');
    expect(call[3]).toMatchObject({ $depth: '10' });
    expect(result.items).toEqual([
      {
        finishDate: '2027-01-01T00:00:00Z',
        hasChildren: false,
        name: '迭代25-2026',
        path: 'RSMP\\迭代25-2026',
        startDate: '2026-12-21T00:00:00Z',
      },
      {
        finishDate: '2026-12-18T00:00:00Z',
        hasChildren: false,
        name: '迭代24-2026',
        path: 'RSMP\\迭代24-2026',
        startDate: '2026-12-07T00:00:00Z',
      },
      {
        finishDate: '2027-01-15T00:00:00Z',
        hasChildren: false,
        name: '迭代26-2026',
        path: 'RSMP\\迭代26-2026',
        startDate: '2027-01-04T00:00:00Z',
      },
    ]);
  });

  it('picks current, next and latest by the dates the nodes carry', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json(tree));

    const { current, latest, next } = await service.iterations('RSMP', now);

    expect(current).toMatchObject({ name: '迭代25-2026', path: 'RSMP\\迭代25-2026' });
    expect(next).toMatchObject({ name: '迭代26-2026', path: 'RSMP\\迭代26-2026' });
    expect(latest).toMatchObject({ name: '迭代26-2026', path: 'RSMP\\迭代26-2026' });
  });

  it('treats a start or finish date of today as current and leaves next empty', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json(tree));

    const onStart = await service.iterations('RSMP', new Date('2026-12-21T00:00:00Z'));
    expect(onStart.current?.name).toBe('迭代25-2026');

    const onFinish = await service.iterations('RSMP', new Date('2027-01-01T00:00:00Z'));
    expect(onFinish.current?.name).toBe('迭代25-2026');

    // After the newest finish date: no current, no next, latest still the max start.
    const after = await service.iterations('RSMP', new Date('2027-06-01T00:00:00Z'));
    expect(after.current).toBeUndefined();
    expect(after.next).toBeUndefined();
    expect(after.latest?.name).toBe('迭代26-2026');
  });

  it('keeps nested iterations with a full path and reports hasChildren', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        children: [
          node('迭代1', { hasChildren: true }, [
            node('迭代1-子1', {
              attributes: {
                finishDate: '2026-12-31T00:00:00Z',
                startDate: '2026-12-01T00:00:00Z',
              },
            }),
          ]),
        ],
        hasChildren: true,
        name: 'Contoso',
      }),
    );

    const result = await service.iterations('Contoso', now);

    expect(result.items[0]).toEqual({
      hasChildren: true,
      name: '迭代1',
      path: 'Contoso\\迭代1',
    });
    expect(result.items[1]).toMatchObject({
      hasChildren: false,
      name: '迭代1-子1',
      path: 'Contoso\\迭代1\\迭代1-子1',
    });
    expect(result.current?.path).toBe('Contoso\\迭代1\\迭代1-子1');
    // The parent has no startDate, so it is neither current nor latest.
    expect(result.latest?.path).toBe('Contoso\\迭代1\\迭代1-子1');
  });

  it('returns an empty list for a project without iteration nodes', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({ children: [], hasChildren: false, name: 'Empty' }),
    );

    await expect(service.iterations('Empty', now)).resolves.toEqual({ items: [] });
  });

  it('rejects a project name that is a path traversal without calling TFS', async () => {
    await expect(service.iterations('..')).rejects.toThrow();
    expect(requestTfs).not.toHaveBeenCalled();
  });
});
