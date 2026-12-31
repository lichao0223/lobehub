import { describe, expect, it } from 'vitest';

import { builtinSkills } from '../index';
import { builtinSkillManifests } from '../manifests';
import { TfsSkill } from './index';

const referencedPaths = (text: string) =>
  [...new Set(text.match(/references\/[\w/.-]+/g) ?? [])].map((path) => path.replace(/\/$/, ''));

describe('TfsSkill', () => {
  it('is registered for both activation and the settings list', () => {
    expect(builtinSkills.map((s) => s.identifier)).toContain('tfs');
    expect(builtinSkillManifests.map((s) => s.identifier)).toContain('tfs');
    expect(builtinSkills.find((s) => s.identifier === 'tfs')?.resources).toBeDefined();
  });
  it('registers every reference the guide points to', () => {
    const resources = Object.keys(TfsSkill.resources ?? {});
    const contents = [
      TfsSkill.content,
      ...Object.values(TfsSkill.resources ?? {}).map((r) => r.content),
    ];

    for (const path of contents.flatMap((text) => referencedPaths(text ?? ''))) {
      expect(resources, `${path} is referenced but not registered`).toContain(path);
    }
  });

  it('only takes data through the lobe-tfs tool and refuses to hold credentials', () => {
    expect(TfsSkill.content).toContain('`lobe-tfs`');
    // The retired way of reading data must not come back through the migration.
    expect(TfsSkill.content).not.toMatch(/tfs_client\.py|TFS_USERNAME|TFS_PASSWORD/);
    expect(TfsSkill.resources?.['references/work-items.md']?.content).not.toMatch(
      /TFS_USERNAME|TFS_PASSWORD/,
    );
  });

  it('answers the open-items question with grouping, overdue and truncation rules', () => {
    expect(TfsSkill.content).toContain('listMyOpenItems');
    expect(TfsSkill.content).toContain('项目 → 状态');
    expect(TfsSkill.content).toContain('逾期');
    expect(TfsSkill.content).toContain('truncated');
  });

  it('teaches large-range slicing and failure triage instead of endless retries', () => {
    expect(TfsSkill.content).toContain('changedSince');
    expect(TfsSkill.content).toContain('请求失败怎么处理');
    expect(TfsSkill.content).toContain('TF401232');
    expect(TfsSkill.content).toContain('HTML 错误页');
    const reference = TfsSkill.resources?.['references/work-items.md']?.content ?? '';
    expect(reference).toContain('HTML 错误页');
    expect(reference).not.toContain('多半是接口层级用错');
  });

  it('reads target date, closed date and effort, closing by closedDate instead of changedSince', () => {
    // The guide used to say the view carried no target date, so agents refused overdue answers.
    expect(TfsSkill.content).not.toContain('不含目标日期');
    expect(TfsSkill.content).not.toContain('不返回目标日期');
    expect(TfsSkill.content).toContain('closedDateFrom');
    expect(TfsSkill.content).toContain('completedWork');
    expect(TfsSkill.content).toContain('含当天');
    const reference = TfsSkill.resources?.['references/work-items.md']?.content ?? '';
    expect(reference).toContain('Microsoft.VSTS.Common.ClosedDate');
    expect(reference).toContain('targetDateTo');
  });

  it('sends an unbound user to settings instead of asking for credentials', () => {
    expect(TfsSkill.content).toContain('TFS_NOT_CONNECTED');
    expect(TfsSkill.content).toContain('设置 → TFS / Azure DevOps');
  });

  it('routes network Git by execution location instead of one command for both', () => {
    // A device run rejects `lh tfs git` outright; a cloud run has no credentials
    // for a plain fetch. The guide has to name both, or the model picks wrong.
    expect(TfsSkill.content).toContain('lh tfs git fetch');
    expect(TfsSkill.content).toContain('PRECONDITION_FAILED');
    expect(TfsSkill.content).toMatch(/设备文件夹会话[\s\S]*?git push/);
  });

  it('describes the write it actually has, and the writes it does not', () => {
    // `createWorkItem` shipped after this guide said "read only"; the stale claim
    // made agents refuse a request the tool can serve.
    expect(TfsSkill.content).toContain('createWorkItem');
    expect(TfsSkill.content).not.toContain('本期工具只读');
    expect(TfsSkill.content).toContain(
      '修改、流转状态、加评论、合并 PR、投票、加 reviewer 都还没上线',
    );
  });

  it('creates the PR through the tool, not by hand', () => {
    // The guide used to say creation did not exist, so agents handed out a
    // creation-page link instead of creating the PR.
    expect(TfsSkill.content).not.toContain('创建能力不存在');
    expect(TfsSkill.content).toContain('createPullRequest');
    // The creation page survives only as the fallback when the tool is unavailable.
    expect(TfsSkill.content).toContain('pullrequestcreate?sourceRef=refs/heads/');
    expect(TfsSkill.content).toContain('不是 PR 链接');
    // Creating a PR through the REST API from the agent is the thing we tell it not to do.
    expect(TfsSkill.content).toContain('不要自己 curl');
  });

  it('forbids refs/pull and ls-remote as PR existence checks', () => {
    // TFS does not expose refs/pull; an empty ls-remote says nothing about a PR.
    expect(TfsSkill.content).toContain('refs/pull/*');
    expect(TfsSkill.content).toContain('git ls-remote');
    expect(TfsSkill.content).toContain('codeReviewId');
  });

  it('uses TFS-declared picklists and defaults instead of guessing values', () => {
    // Creation failed six times in a row on one picklist field whose allowed
    // values the type metadata never carries: the guide has to say where the
    // real choices come from and forbid trying near-synonyms.
    expect(TfsSkill.content).toContain('allowedValues');
    expect(TfsSkill.content).toContain('defaultValue');
    expect(TfsSkill.content).toContain('invalidListValue');
    expect(TfsSkill.content).toContain('绝不猜');
    expect(TfsSkill.content).toContain('一次问完');
    const reference = TfsSkill.resources?.['references/work-items.md']?.content ?? '';
    expect(reference).toContain('allowedValues');
    expect(reference).toContain('defaultValue');
    expect(reference).toContain('invalidListValue');
    expect(reference).toContain('项目自定义字段');
    expect(reference).toContain('GUID');
  });

  it('reads iterations from the tool instead of inferring dates from their names', () => {
    expect(TfsSkill.content).toContain('listIterations');
    expect(TfsSkill.content).toContain('current');
    expect(TfsSkill.content).toContain('next');
    expect(TfsSkill.content).toContain('latest');
    expect(TfsSkill.content).toMatch(/不许靠迭代命名规律推断日期/);
    const reference = TfsSkill.resources?.['references/work-items.md']?.content ?? '';
    expect(reference).toContain('listIterations');
    expect(reference).toContain('startDate'); // returned by listIterations
  });

  it('stays generic: no project-specific files, references, examples or hard-coded required sets', () => {
    const resourceEntries = Object.entries(TfsSkill.resources ?? {});
    expect(resourceEntries.map(([path]) => path)).toEqual(['references/work-items.md']);

    const texts = [
      TfsSkill.content,
      TfsSkill.description ?? '',
      ...resourceEntries.map(([, resource]) => resource.content ?? ''),
    ];
    const all = [resourceEntries.map(([path]) => path).join('\n'), ...texts].join('\n');

    const legacyProject = ['R', 'S', 'M', 'P'].join('');
    expect(all).not.toMatch(new RegExp(legacyProject, 'i'));
    // No private custom-field GUIDs baked into the guide as a required-field list.
    expect(all).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);

    // Creation reads per-project / per-type metadata instead of a fixed list.
    expect(TfsSkill.content).toContain('listWorkItemTypes');
    expect(TfsSkill.content).toContain('alwaysRequired');
    expect(TfsSkill.content).toContain('referenceName');
    const reference = TfsSkill.resources?.['references/work-items.md']?.content ?? '';
    expect(reference).toContain('alwaysRequired');
    expect(reference).toContain('referenceName');
  });
});
