import type { BuiltinSkillManifest } from '@lobechat/types';

export const TfsIdentifier = 'tfs';

export const TfsManifest: BuiltinSkillManifest = {
  avatar: '🧾',
  description:
    'Work with the TFS / Azure DevOps Server of the account the user bound on the server: read work ' +
    'items (list projects and types, answer 「我有哪些没完成的任务」, query by project / type / state / ' +
    'assignee / iteration / changed-since, read details), create one work item, create a pull ' +
    'request, and push branches to a TFS repository from the cloud sandbox or the bound device ' +
    'folder. Activates whenever the user asks about their TFS tasks, bugs, 工作项, TFS repo or TFS ' +
    'pull request. Work items and pull requests run through the `lobe-tfs` tool; the credentials ' +
    'never leave the server, so never ask for a password or PAT.',
  identifier: TfsIdentifier,
  name: 'tfs',
  source: 'builtin',
  title: 'TFS 工作项',
};
