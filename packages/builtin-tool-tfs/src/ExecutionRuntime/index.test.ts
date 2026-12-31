import { describe, expect, it, vi } from 'vitest';

import type { TfsToolService } from '../types';
import { tfsErrorCode, TfsExecutionRuntime } from './index';

const list = (items: any[] = [], truncated = false) => ({
  items,
  total: items.length,
  truncated,
});

const service = (overrides: Partial<TfsToolService> = {}): TfsToolService => ({
  createPullRequest: vi.fn().mockResolvedValue(pullRequest),
  createWorkItem: vi.fn().mockResolvedValue({ created }),
  getWorkItem: vi.fn().mockResolvedValue(list()),
  listIterations: vi.fn().mockResolvedValue({ items: [] }),
  listMyOpenItems: vi.fn().mockResolvedValue(list()),
  listProjects: vi.fn().mockResolvedValue([]),
  listWorkItemTypes: vi.fn().mockResolvedValue([]),
  queryWorkItems: vi.fn().mockResolvedValue(list()),
  ...overrides,
});

const iteration25 = {
  finishDate: '2027-01-01T00:00:00Z',
  hasChildren: false,
  name: '迭代25-2026',
  path: 'RSMP\\迭代25-2026',
  startDate: '2026-12-21T00:00:00Z',
};
const iteration26 = {
  finishDate: '2027-01-15T00:00:00Z',
  hasChildren: false,
  name: '迭代26-2026',
  path: 'RSMP\\迭代26-2026',
  startDate: '2027-01-04T00:00:00Z',
};

const created = {
  defaulted: ['Custom.Source'],
  id: 9001,
  inherited: ['System.AreaPath'],
  submitted: [{ field: 'System.Title', value: 't' }],
  url: 'https://tfs.example.com/Collection/Contoso/_workitems/edit/9001',
};

const item = {
  changedDate: '2026-01-02T03:04:05.000Z',
  id: 42,
  state: 'Active',
  title: 'Fix the pump',
  workItemType: 'Bug',
};

const pullRequest = {
  existing: false,
  pullRequestId: 807159,
  sourceRefName: 'refs/heads/fix/tfs-create-pr',
  status: 'active',
  targetRefName: 'refs/heads/master',
  title: 'TFS 建 PR',
  url: 'https://tfs.example.com/Collection/Contoso/_git/Contoso-web/pullrequest/807159',
};

const prInput = {
  project: 'Contoso',
  repository: 'Contoso-web',
  sourceBranch: 'fix/tfs-create-pr',
  targetBranch: 'master',
  title: 'TFS 建 PR',
};

describe('tfsErrorCode', () => {
  it.each([
    [new Error('TFS_NOT_CONNECTED'), 'TFS_NOT_CONNECTED'],
    [new Error('TFS_NOT_CONFIGURED'), 'TFS_NOT_CONFIGURED'],
    [new Error('WIQL_REJECTED'), 'WIQL_REJECTED'],
    [new Error('TFS_INVALID_QUERY'), 'WIQL_REJECTED'],
    [new Error('connect ECONNREFUSED 10.0.0.1:8080'), 'TFS_REQUEST_FAILED'],
    ['boom', 'TFS_REQUEST_FAILED'],
  ])('maps %s to %s', (error, code) => {
    expect(tfsErrorCode(error)).toBe(code);
  });
});

describe('TfsExecutionRuntime', () => {
  it('lists projects with their ids', async () => {
    const runtime = new TfsExecutionRuntime(
      service({ listProjects: vi.fn().mockResolvedValue([{ id: 'p-1', name: 'Contoso' }]) }),
    );

    const result = await runtime.listProjects();

    expect(result.success).toBe(true);
    expect(result.content).toContain('Contoso (p-1)');
    expect(result.state).toEqual({ projects: [{ id: 'p-1', name: 'Contoso' }] });
  });

  it('requires `project` for listWorkItemTypes', async () => {
    const listWorkItemTypes = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ listWorkItemTypes }));

    const result = await runtime.listWorkItemTypes({ project: '  ' } as any);

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('INVALID_ARGUMENTS');
    expect(listWorkItemTypes).not.toHaveBeenCalled();
  });

  it('reads field metadata for a target type and keeps the plain list call', async () => {
    const fields = [
      { alwaysRequired: true, name: 'Title', referenceName: 'System.Title' },
      { alwaysRequired: false, name: 'Description', referenceName: 'System.Description' },
    ];
    const listWorkItemTypes = vi
      .fn()
      .mockResolvedValueOnce([{ description: 'Bug description', name: 'Bug' }])
      .mockResolvedValueOnce([{ description: '', fields, name: 'Bug' }]);
    const runtime = new TfsExecutionRuntime(service({ listWorkItemTypes }));

    const listed = await runtime.listWorkItemTypes({ project: 'Contoso' });
    expect(listWorkItemTypes).toHaveBeenNthCalledWith(1, { project: 'Contoso' });
    expect(listed.success).toBe(true);
    expect(listed.content).toContain('Work item types in Contoso: 1');
    expect(listed.content).toContain('Bug — Bug description');
    expect(listed.state).toEqual({
      workItemTypes: [{ description: 'Bug description', name: 'Bug' }],
    });

    const detailed = await runtime.listWorkItemTypes({ project: 'Contoso', type: 'Bug' });
    expect(listWorkItemTypes).toHaveBeenNthCalledWith(2, { project: 'Contoso', type: 'Bug' });
    expect(detailed.success).toBe(true);
    expect(detailed.content).toContain('System.Title');
    expect(detailed.content).toContain('alwaysRequired');
    expect(detailed.content).toContain('Description (System.Description)');
    expect(detailed.state).toEqual({
      workItemTypes: [{ description: '', fields, name: 'Bug' }],
    });
  });

  it('summarises real allowed values and defaults on the alwaysRequired fields', async () => {
    const fields = [
      {
        alwaysRequired: true,
        allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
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
      { alwaysRequired: true, name: '说明', referenceName: 'System.Description' },
      {
        allowedValues: ['否', '是'],
        alwaysRequired: false,
        name: '是否已自测',
        referenceName: 'Custom.SelfTest',
      },
    ];
    const listWorkItemTypes = vi
      .fn()
      .mockResolvedValue([{ description: '', fields, name: '用户情景' }]);
    const runtime = new TfsExecutionRuntime(service({ listWorkItemTypes }));

    const result = await runtime.listWorkItemTypes({ project: 'Contoso', type: '用户情景' });

    expect(result.success).toBe(true);
    expect(result.content).toContain(
      '- 优先级别 (Custom.Prio) [alwaysRequired] 可选值 [0-紧急 | 1-高 | 2-中 | 3-低]',
    );
    expect(result.content).toContain(
      '- 需求来源 (Custom.Source) [alwaysRequired] 默认值「产品规划」，用户未指定时可直接采用；可选值 [产品规划 | 项目可研范围内 | 项目可研范围外]',
    );
    expect(result.content).toContain('- 说明 (System.Description) [alwaysRequired]');
    // An optional field's picklist is metadata, not part of the required-field summary line.
    expect(result.content).toContain('- 是否已自测 (Custom.SelfTest)');
    expect(result.content).not.toContain('是否已自测 (Custom.SelfTest) 可选值');
    expect(result.state).toEqual({
      workItemTypes: [{ description: '', fields, name: '用户情景' }],
    });
  });

  it('rejects a blank type and fails when type metadata carries no fields', async () => {
    const listWorkItemTypes = vi
      .fn()
      .mockResolvedValue([{ description: '', fields: [], name: 'Bug' }]);
    const runtime = new TfsExecutionRuntime(service({ listWorkItemTypes }));

    const blank = await runtime.listWorkItemTypes({ project: 'Contoso', type: '  ' });
    expect(blank.success).toBe(false);
    expect(blank.error.code).toBe('INVALID_ARGUMENTS');
    expect(listWorkItemTypes).not.toHaveBeenCalled();

    const empty = await runtime.listWorkItemTypes({ project: 'Contoso', type: 'Bug' });
    expect(empty.success).toBe(false);
    expect(empty.error.code).toBe('TFS_REQUEST_FAILED');
    expect(empty.content).toContain('TFS_METADATA_UNAVAILABLE');
  });

  it('requires `project` for listIterations', async () => {
    const listIterations = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ listIterations }));

    const result = await runtime.listIterations({ project: '  ' } as any);

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('INVALID_ARGUMENTS');
    expect(listIterations).not.toHaveBeenCalled();
  });

  // The model reads current/next/latest first, then the list, then how to filter.
  it('puts current, next and latest on top and lists every iteration with its dates', async () => {
    const listIterations = vi.fn().mockResolvedValue({
      current: iteration25,
      items: [iteration25, iteration26],
      latest: iteration26,
      next: iteration26,
    });
    const runtime = new TfsExecutionRuntime(service({ listIterations }));

    const result = await runtime.listIterations({ project: 'RSMP' });

    expect(listIterations).toHaveBeenCalledWith({ project: 'RSMP' });
    expect(result.success).toBe(true);
    const lines = result.content.split('\n');
    expect(lines[0]).toBe('当前迭代: 迭代25-2026 (RSMP\\迭代25-2026)');
    expect(lines[1]).toBe('下一个: 迭代26-2026 (RSMP\\迭代26-2026)');
    expect(lines[2]).toBe('最新: 迭代26-2026 (RSMP\\迭代26-2026)');
    expect(result.content).toContain(
      '- 迭代25-2026 (RSMP\\迭代25-2026) — 2026-12-21T00:00:00Z ~ 2027-01-01T00:00:00Z',
    );
    expect(result.content).toContain('iteration');
    expect(result.content).toContain('queryWorkItems');
    expect(result.state).toEqual({ iterations: [iteration25, iteration26] });
  });

  it('writes 无 for any of the three an empty project does not have', async () => {
    const runtime = new TfsExecutionRuntime(service());

    const result = await runtime.listIterations({ project: 'Empty' });

    expect(result.success).toBe(true);
    const lines = result.content.split('\n');
    expect(lines.slice(0, 3)).toEqual(['当前迭代: 无', '下一个: 无', '最新: 无']);
    expect(result.state).toEqual({ iterations: [] });
  });

  it('formats open work items and reports truncation', async () => {
    const runtime = new TfsExecutionRuntime(
      service({ listMyOpenItems: vi.fn().mockResolvedValue(list([item], true)) }),
    );

    const result = await runtime.listMyOpenItems({ project: 'Contoso', top: 50 });

    expect(result.success).toBe(true);
    expect(result.content).toContain('#42 · Fix the pump · Bug · Active · 2026-01-02');
    expect(result.content).toContain('truncated');
    expect(result.state).toEqual({ truncated: true, workItems: [item] });
  });

  it('appends target date, closed date and completed work only when present', async () => {
    const dated = {
      ...item,
      closedDate: '2026-12-14T02:00:00.000Z',
      completedWork: 8,
      targetDate: '2026-12-31T16:00:00.000Z',
    };
    const runtime = new TfsExecutionRuntime(
      service({ queryWorkItems: vi.fn().mockResolvedValue(list([dated, item])) }),
    );

    const result = await runtime.queryWorkItems({});

    const lines = result.content.split('\n');
    expect(lines[1]).toBe(
      '#42 · Fix the pump · Bug · Active · 2026-01-02 · 目标 2026-12-31 · 关闭 2026-12-14 · 已完成 8',
    );
    // An item without those fields keeps the old six-part format.
    expect(lines[2]).toBe('#42 · Fix the pump · Bug · Active · 2026-01-02');
    expect(result.state).toEqual({ truncated: false, workItems: [dated, item] });
  });

  it('rejects an out-of-range `top` without calling the service', async () => {
    const queryWorkItems = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ queryWorkItems }));

    for (const top of [0, 1001, 2.5]) {
      const result = await runtime.queryWorkItems({ top } as any);
      expect(result.success).toBe(false);
      expect(result.error.code).toBe('INVALID_ARGUMENTS');
    }
    expect(queryWorkItems).not.toHaveBeenCalled();
  });

  it('requires at least one positive id for getWorkItem', async () => {
    const getWorkItem = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ getWorkItem }));

    const empty = await runtime.getWorkItem({ ids: [] });
    const invalid = await runtime.getWorkItem({ ids: [-1, 0] as any });

    expect(empty.error.code).toBe('INVALID_ARGUMENTS');
    expect(invalid.error.code).toBe('INVALID_ARGUMENTS');
    expect(getWorkItem).not.toHaveBeenCalled();
  });

  it('keeps a TFS failure stable and actionable', async () => {
    const runtime = new TfsExecutionRuntime(
      service({ listMyOpenItems: vi.fn().mockRejectedValue(new Error('TFS_NOT_CONNECTED')) }),
    );

    const result = await runtime.listMyOpenItems({});

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('TFS_NOT_CONNECTED');
    // The hint says what to do; the code alone is not actionable.
    expect(result.content).toContain('Settings → Integrations → TFS');
    expect(result.content).not.toContain('password');
  });

  // The transport now reports `TFS_REQUEST_FAILED (HTTP 500): <TFS body>`; the body names
  // the field the rule engine rejected, which is the only actionable part.
  it('keeps the HTTP status and the TFS body detail in the content', async () => {
    const runtime = new TfsExecutionRuntime(
      service({
        listMyOpenItems: vi
          .fn()
          .mockRejectedValue(
            new Error(
              'TFS_REQUEST_FAILED (HTTP 500): {"message":"TF401320: 规则验证错误\\nRuleValidationErrors: Microsoft.VSTS.Common.Activity 不能为空"}',
            ),
          ),
      }),
    );

    const result = await runtime.listMyOpenItems({});

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('TFS_REQUEST_FAILED');
    expect(result.content).toContain('HTTP 500');
    expect(result.content).toContain('TF401320');
    expect(result.content).toContain('Microsoft.VSTS.Common.Activity');
  });

  // Before, `detail !== code` swallowed the detail whenever the message was exactly the code.
  it('appends the detail even when it equals the code', async () => {
    const runtime = new TfsExecutionRuntime(
      service({ listMyOpenItems: vi.fn().mockRejectedValue(new Error('TFS_REQUEST_FAILED')) }),
    );

    const result = await runtime.listMyOpenItems({});

    expect(result.content).toContain('(TFS_REQUEST_FAILED)');
  });

  it('requires project, type and title before any creation call', async () => {
    const createWorkItem = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ createWorkItem }));

    for (const args of [{}, { project: 'Contoso' }, { project: 'Contoso', type: '任务' }]) {
      const result = await runtime.createWorkItem(args as any);
      expect(result.success).toBe(false);
      expect(result.error.code).toBe('INVALID_ARGUMENTS');
    }
    expect(createWorkItem).not.toHaveBeenCalled();
  });

  // REQUIRED_FIELDS_MISSING must carry the whole gap list, not just the first gap.
  it('reports every missing field as REQUIRED_FIELDS_MISSING without creating anything', async () => {
    const missing = [
      { field: 'System.AreaPath', hint: '父项的区域路径，或用户指定', label: '区域路径' },
      { field: 'Microsoft.VSTS.Common.Activity', hint: '须经用户确认', label: '活动' },
    ];
    const runtime = new TfsExecutionRuntime(
      service({ createWorkItem: vi.fn().mockResolvedValue({ missing }) }),
    );

    const result = await runtime.createWorkItem({ project: 'Contoso', title: 't', type: '任务' });

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('REQUIRED_FIELDS_MISSING');
    expect(result.state).toEqual({ missingFields: missing });
    expect(result.content).toContain('区域路径（System.AreaPath）');
    expect(result.content).toContain('活动（Microsoft.VSTS.Common.Activity）');
    expect(result.content).toContain('不要自行填默认值');
  });

  it('puts the real allowed values and declared defaults on every missing field line', async () => {
    const missing = [
      {
        allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
        field: 'Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f',
        hint: '向用户确认该字段的真实值。',
        label: '优先级别',
      },
      {
        allowedValues: ['产品规划', '项目可研范围内', '项目可研范围外'],
        defaultValue: '产品规划',
        field: 'Custom.c0bbbe4f-ce7f-48ef-bda0-02b9ba20fdc0',
        hint: '向用户确认该字段的真实值。',
        label: '需求来源',
      },
      { field: 'System.Description', hint: '向用户确认该字段的真实值。', label: '说明' },
    ];
    const runtime = new TfsExecutionRuntime(
      service({ createWorkItem: vi.fn().mockResolvedValue({ missing }) }),
    );

    const result = await runtime.createWorkItem({
      project: 'Contoso',
      title: 't',
      type: '用户情景',
    });

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('REQUIRED_FIELDS_MISSING');
    expect(result.content).toContain(
      '- 优先级别（Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f）: 可选值 [0-紧急 | 1-高 | 2-中 | 3-低]；不要自行编造值。',
    );
    expect(result.content).toContain(
      '- 需求来源（Custom.c0bbbe4f-ce7f-48ef-bda0-02b9ba20fdc0）: 默认值「产品规划」，用户未指定时可直接采用；可选值 [产品规划 | 项目可研范围内 | 项目可研范围外]；不要自行编造值。',
    );
    // A field with neither choices nor default says so plainly and keeps the anti-guessing rule.
    expect(result.content).toContain(
      '- 说明（System.Description）: TFS 未声明可选值，向用户确认该字段的真实值；不要自行编造值。',
    );
    expect(result.state).toEqual({ missingFields: missing });
  });

  it('reports TFS-declared defaults prefilled before the gap list', async () => {
    const missing = [
      {
        allowedValues: ['0-紧急', '1-高', '2-中', '3-低'],
        field: 'Custom.Prio',
        hint: 'h',
        label: '优先级别',
      },
    ];
    const defaulted = [{ field: 'Custom.Source', label: '需求来源', value: '产品规划' }];
    const runtime = new TfsExecutionRuntime(
      service({ createWorkItem: vi.fn().mockResolvedValue({ defaulted, missing }) }),
    );

    const result = await runtime.createWorkItem({
      project: 'Contoso',
      title: 't',
      type: '用户情景',
    });

    expect(result.success).toBe(false);
    expect(result.error.code).toBe('REQUIRED_FIELDS_MISSING');
    expect(result.content).toContain(
      '- 需求来源（Custom.Source）: 默认值「产品规划」，用户未指定时可直接采用',
    );
    expect(result.content).toContain(
      '- 优先级别（Custom.Prio）: 可选值 [0-紧急 | 1-高 | 2-中 | 3-低]；不要自行编造值。',
    );
    expect(result.state).toEqual({ defaultedFields: defaulted, missingFields: missing });
  });

  it('reports the new id, browser link and the exact submitted fields', async () => {
    const runtime = new TfsExecutionRuntime(service());

    const result = await runtime.createWorkItem({ project: 'Contoso', title: 't', type: '任务' });

    expect(result.success).toBe(true);
    expect(result.content).toContain('Work item created: #9001');
    expect(result.content).toContain('_workitems/edit/9001');
    expect(result.content).toContain('Inherited from the parent: System.AreaPath');
    expect(result.content).toContain('Defaulted from TFS: Custom.Source');
    expect(result.content).toContain('System.Title: "t"');
    expect(result.state).toEqual({ createdWorkItem: created });
  });

  it('omits the Defaulted from TFS line when nothing was defaulted', async () => {
    const createdWithoutDefaults = { ...created, defaulted: [] };
    const runtime = new TfsExecutionRuntime(
      service({ createWorkItem: vi.fn().mockResolvedValue({ created: createdWithoutDefaults }) }),
    );

    const result = await runtime.createWorkItem({ project: 'Contoso', title: 't', type: '任务' });

    expect(result.success).toBe(true);
    expect(result.content).not.toContain('Defaulted from TFS');
    expect(result.state).toEqual({ createdWorkItem: createdWithoutDefaults });
  });

  it('forwards the metadata-keyed fields map to createWorkItem', async () => {
    const createWorkItem = vi.fn().mockResolvedValue({ created });
    const runtime = new TfsExecutionRuntime(service({ createWorkItem }));
    const fields = { 'Custom.Count': 0, 'Custom.Flag': false, 'System.Description': 'd' };

    const result = await runtime.createWorkItem({
      fields,
      project: 'Contoso',
      title: 't',
      type: 'Bug',
    });

    expect(result.success).toBe(true);
    expect(createWorkItem).toHaveBeenCalledWith({
      fields,
      project: 'Contoso',
      title: 't',
      type: 'Bug',
    });
  });

  it('rejects a non-object fields argument before calling the service', async () => {
    const createWorkItem = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ createWorkItem }));

    for (const fields of ['x', 1, null, [] as any]) {
      const result = await runtime.createWorkItem({
        fields,
        project: 'Contoso',
        title: 't',
        type: 'Bug',
      } as any);
      expect(result.success).toBe(false);
      expect(result.error.code).toBe('INVALID_ARGUMENTS');
    }
    expect(createWorkItem).not.toHaveBeenCalled();
  });

  it('creates a pull request and reports the singular PR link', async () => {
    const runtime = new TfsExecutionRuntime(service());

    const result = await runtime.createPullRequest(prInput);

    expect(result.success).toBe(true);
    expect(result.content).toContain('Pull request created: #807159');
    expect(result.content).toContain('/pullrequest/807159');
    expect(result.content).not.toContain('pullrequests/');
    expect(result.state).toEqual({ pullRequest });
  });

  it('reports an existing PR as existing instead of newly created', async () => {
    const runtime = new TfsExecutionRuntime(
      service({ createPullRequest: vi.fn().mockResolvedValue({ ...pullRequest, existing: true }) }),
    );

    const result = await runtime.createPullRequest(prInput);

    expect(result.content).toContain('nothing was created');
    expect(result.content).not.toContain('Pull request created');
  });

  it('rejects a missing title or branch before calling the service', async () => {
    const createPullRequest = vi.fn();
    const runtime = new TfsExecutionRuntime(service({ createPullRequest }));

    for (const patch of [
      { title: ' ' },
      { sourceBranch: '' },
      { targetBranch: '' },
      { project: '' },
      { repository: '' },
    ]) {
      const result = await runtime.createPullRequest({ ...prInput, ...patch });
      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('INVALID_ARGUMENTS');
    }
    // A missing target must not fall back to master/main.
    expect((await runtime.createPullRequest({ ...prInput, targetBranch: '' })).content).toContain(
      'Never guess master/main',
    );
    expect(createPullRequest).not.toHaveBeenCalled();
  });

  it('maps a TFS 400 on PR creation to a readable failure', async () => {
    const runtime = new TfsExecutionRuntime(
      service({
        createPullRequest: vi
          .fn()
          .mockRejectedValue(
            new Error('TFS_REQUEST_FAILED (HTTP 400): TF401398: 源分支和/或目标分支不再存在'),
          ),
      }),
    );

    const result = await runtime.createPullRequest(prInput);

    expect(result.success).toBe(false);
    expect(result.error?.code).toBe('TFS_REQUEST_FAILED');
    expect(result.content).toContain('HTTP 400');
    expect(result.content).toContain('TF401398');
  });
});
