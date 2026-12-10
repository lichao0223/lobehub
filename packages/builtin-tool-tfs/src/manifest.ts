import type { BuiltinToolManifest } from '@lobechat/types';

import { systemPrompt } from './systemRole';
import { TfsApiName, TfsIdentifier } from './types';

const ids = { items: { type: 'number' }, type: 'array' } as const;

export const TfsManifest: BuiltinToolManifest = {
  api: [
    {
      description:
        'List the TFS team projects the bound account can reach. Call it before asking the user to name a project.',
      name: TfsApiName.listProjects,
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    {
      description:
        'List the work item types a TFS project defines (需求 / 任务 / Bug …), with their descriptions.',
      name: TfsApiName.listWorkItemTypes,
      parameters: {
        additionalProperties: false,
        properties: {
          project: {
            description: 'Team project name, as listProjects reports it.',
            type: 'string',
          },
        },
        required: ['project'],
        type: 'object',
      },
    },
    {
      description:
        'Read the work items assigned to the signed-in user that are still open (closed states are excluded by default). Answers "我有哪些没完成的任务".',
      name: TfsApiName.listMyOpenItems,
      parameters: {
        additionalProperties: false,
        properties: {
          changedSince: {
            description: 'Only items changed on or after this day (YYYY-MM-DD).',
            type: 'string',
          },
          excludeStates: {
            description:
              'States to treat as closed. Defaults to the closed/done states of the common templates.',
            items: { type: 'string' },
            type: 'array',
          },
          iteration: { description: 'Iteration path; includes child iterations.', type: 'string' },
          project: { description: 'Team project name. Omit to search all projects.' },
          top: {
            description: 'Page size, 1-1000. Defaults to 200. A truncated answer matched more.',
            type: 'number',
          },
          types: {
            description: 'Work item type names to include.',
            items: { type: 'string' },
            type: 'array',
          },
        },
        type: 'object',
      },
    },
    {
      description:
        'Query TFS work items with structured filters. The WIQL is built server-side — never send a raw query.',
      name: TfsApiName.queryWorkItems,
      parameters: {
        additionalProperties: false,
        properties: {
          areaPath: { description: 'Area path; includes child areas.', type: 'string' },
          assignedTo: { description: 'Display name, unique name or "@Me".', type: 'string' },
          changedSince: {
            description: 'Only items changed on or after this day (YYYY-MM-DD).',
            type: 'string',
          },
          iteration: { description: 'Iteration path; includes child iterations.', type: 'string' },
          orderBy: {
            description: 'Sort order. Defaults to the server order.',
            enum: ['changed', 'created', 'priority'],
            type: 'string',
          },
          project: { description: 'Team project name.', type: 'string' },
          states: {
            description: 'Workflow states to include.',
            items: { type: 'string' },
            type: 'array',
          },
          top: { description: 'Page size, 1-1000. Defaults to 200.', type: 'number' },
          types: {
            description: 'Work item type names to include.',
            items: { type: 'string' },
            type: 'array',
          },
        },
        type: 'object',
      },
    },
    {
      description:
        'Read details (title, state, type, assignee, dates) for work item ids you already have. At most 1000 ids per call.',
      name: TfsApiName.getWorkItem,
      parameters: {
        additionalProperties: false,
        properties: { ids: { ...ids, description: 'Work item ids, from a previous call.' } },
        required: ['ids'],
        type: 'object',
      },
    },
    {
      description:
        'Create ONE work item. Call it only after echoing the fields you are about to submit and the user confirmed them. When a field the project requires is missing, nothing is submitted and the gaps come back instead — ask the user for them; never invent a default. Batch creation and state transitions are out of scope.',
      name: TfsApiName.createWorkItem,
      parameters: {
        additionalProperties: false,
        properties: {
          acceptanceCriteria: {
            description:
              'Microsoft.VSTS.Common.AcceptanceCriteria. RSMP 用户情景 requires it; ask the user, never invent criteria.',
            type: 'string',
          },
          activity: {
            description:
              'Microsoft.VSTS.Common.Activity. A project may require it (RSMP 任务: usually 开发 for code work).',
            type: 'string',
          },
          areaPath: {
            description:
              'System.AreaPath. Omit to inherit it from parentId; a real value must come from the parent or the user.',
            type: 'string',
          },
          assignedTo: {
            description: 'System.AssignedTo. Omit to inherit it from parentId.',
            type: 'string',
          },
          description: { description: 'System.Description.', type: 'string' },
          iterationPath: {
            description:
              'System.IterationPath. Omit to inherit it from parentId; a real value must come from the parent or the user.',
            type: 'string',
          },
          keyModule: {
            description:
              'Custom.e90d429f… 是否涉及重点模块 (picklist). RSMP 用户情景 requires it; only a value TFS accepts, confirmed by the user.',
            type: 'string',
          },
          originalEstimate: {
            description:
              'Microsoft.VSTS.Scheduling.OriginalEstimate, in days. Required by some process templates; ask the user instead of guessing.',
            type: 'number',
          },
          parentId: {
            description:
              'Parent work item id. Its area path, iteration path, assignee and target date fill the fields you left unset.',
            type: 'number',
          },
          priorityLevel: {
            description:
              'Custom.33013e1b… 优先级别 (picklist, e.g. 1-高) — not the numeric Priority field. RSMP 用户情景 requires it.',
            type: 'string',
          },
          project: {
            description: 'Team project name, as listProjects reports it.',
            type: 'string',
          },
          releaseVersion: {
            description:
              'Custom.90c20a2f… 版本, the release the requirement belongs to. RSMP 用户情景 requires it; ask the user.',
            type: 'string',
          },
          remainingWork: {
            description:
              'Microsoft.VSTS.Scheduling.RemainingWork, in days. Ask the user; do not copy originalEstimate yourself.',
            type: 'number',
          },
          targetDate: {
            description:
              'Microsoft.VSTS.Scheduling.TargetDate as an ISO date/time. Omit to inherit it from parentId.',
            type: 'string',
          },
          title: {
            description: 'System.Title, the one field every work item requires.',
            type: 'string',
          },
          type: {
            description: 'Work item type name as the project defines it (任务 / Bug / 需求 …).',
            type: 'string',
          },
          valueArea: {
            description:
              'Microsoft.VSTS.Common.ValueArea (picklist, e.g. 业务). RSMP 用户情景 requires it; ask the user.',
            type: 'string',
          },
        },
        required: ['project', 'type', 'title'],
        type: 'object',
      },
    },
    {
      description:
        'Create ONE pull request over the TFS REST API, so the user gets a real PR link instead of a creation page. Branch names are short (`fix/x`); the server adds `refs/heads/`. `targetBranch` is required — never guess master/main. An active PR for the same source→target is returned instead of creating a duplicate. The returned `url` is the PR page and can be given to the user as-is.',
      name: TfsApiName.createPullRequest,
      parameters: {
        additionalProperties: false,
        properties: {
          description: { description: 'PR description. Omit for none.', type: 'string' },
          project: {
            description: 'Team project name, as listProjects reports it.',
            type: 'string',
          },
          repository: { description: 'Git repository name inside the project.', type: 'string' },
          sourceBranch: {
            description: 'Source branch short name, e.g. `fix/tfs-create-pr` (no `refs/heads/`).',
            type: 'string',
          },
          targetBranch: {
            description:
              'Target branch short name, e.g. `master`. Required: never guess it — ask the user when unknown.',
            type: 'string',
          },
          title: { description: 'PR title. TFS rejects a request without one.', type: 'string' },
        },
        required: ['project', 'repository', 'sourceBranch', 'targetBranch', 'title'],
        type: 'object',
      },
    },
  ],
  identifier: TfsIdentifier,
  meta: {
    avatar: '🧾',
    description: 'Read and create TFS work items with the account bound on the server',
    title: 'TFS',
  },
  systemRole: systemPrompt,
  type: 'builtin',
};
