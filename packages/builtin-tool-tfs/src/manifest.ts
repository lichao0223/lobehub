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
        "List the work item types a TFS project defines (需求 / 任务 / Bug …), with their descriptions. Pass `type` to also read that type's field metadata for this project: each field's `referenceName`, `name`, `alwaysRequired`, `helpText`, and — where TFS declares them — `defaultValue` and the real `allowedValues` (required fields). Read the metadata before creating a work item of that type.",
      name: TfsApiName.listWorkItemTypes,
      parameters: {
        additionalProperties: false,
        properties: {
          project: {
            description: 'Team project name, as listProjects reports it.',
            type: 'string',
          },
          type: {
            description:
              "Optional work item type name. When set, returns the field metadata of that type in this project (referenceName, name, alwaysRequired, helpText, defaultValue, allowedValues); omit it to list the project's work item types only.",
            type: 'string',
          },
        },
        required: ['project'],
        type: 'object',
      },
    },
    {
      description:
        'Read a TFS project\'s iteration tree with each iteration\'s start and finish dates, and which one is current, next and latest. Answers "某项目最新迭代是哪个". Pass a returned `path` straight to queryWorkItems `iteration` to filter; never infer dates from iteration names.',
      name: TfsApiName.listIterations,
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
        'Query TFS work items with structured filters. The WIQL is built server-side — never send a raw query. Each item carries targetDate / closedDate and the effort fields its type defines (completedWork, originalEstimate, remainingWork, storyPoints, effort).',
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
          closedDateFrom: {
            description: 'Closed date on or after this day (YYYY-MM-DD).',
            type: 'string',
          },
          closedDateTo: {
            description: 'Closed date on or before this day (YYYY-MM-DD, that day included).',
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
          targetDateFrom: {
            description: 'Target date on or after this day (YYYY-MM-DD).',
            type: 'string',
          },
          targetDateTo: {
            description: 'Target date on or before this day (YYYY-MM-DD, that day included).',
            type: 'string',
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
        'Read details (title, state, type, assignee, changed date, target date, closed date and effort) for work item ids you already have. At most 1000 ids per call.',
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
        "Create ONE work item. First call listWorkItemTypes with this project and type to read the type's field metadata and collect every field marked alwaysRequired. Echo the exact fields you are about to submit and wait for the user to confirm. TFS's own declared defaults for unset required fields are filled in and reported as `defaulted`. When a required field is missing, nothing is submitted and every gap comes back with the real `allowedValues` / `defaultValue` TFS accepts — ask the user and choose from those lists; never guess or invent a value. If the metadata cannot be read, nothing is submitted. Batch creation and state transitions are out of scope.",
      name: TfsApiName.createWorkItem,
      parameters: {
        additionalProperties: false,
        properties: {
          fields: {
            additionalProperties: true,
            description:
              'Field values keyed by TFS referenceName from listWorkItemTypes metadata (e.g. `System.Description`). Only fields that metadata defines for this project and type are allowed; server-managed fields and `System.Title` (use `title`) are rejected. Values are a string, finite number or boolean.',
            type: 'object',
          },
          parentId: {
            description:
              'Parent work item id. When the type metadata defines them, its area path, iteration path, assignee and target date fill the fields you left unset.',
            type: 'number',
          },
          project: {
            description: 'Team project name, as listProjects reports it.',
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
