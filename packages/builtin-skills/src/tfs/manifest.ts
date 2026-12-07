import type { BuiltinSkillManifest } from '@lobechat/types';

export const TfsIdentifier = 'tfs';

export const TfsManifest: BuiltinSkillManifest = {
  avatar: '🧾',
  description:
    'Read the TFS / Azure DevOps Server work items of the account the user bound on the server: ' +
    'list projects and work item types, answer 「我有哪些没完成的任务」, query by project / type / ' +
    'state / assignee / iteration / changed-since, and read item details. Activates whenever the ' +
    'user asks about their TFS tasks, bugs or 工作项. Queries run through the `lobe-tfs` tool; the ' +
    'credentials never leave the server, so never ask for a password or PAT.',
  identifier: TfsIdentifier,
  name: 'tfs',
  source: 'builtin',
  title: 'TFS 工作项',
};
