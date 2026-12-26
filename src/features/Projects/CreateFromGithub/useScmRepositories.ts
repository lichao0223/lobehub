import useSWR from 'swr';

import { useActiveWorkspaceId } from '@/business/client/hooks/useActiveWorkspaceId';
import { scmKeys } from '@/libs/swr/keys';
import { scmService } from '@/services/scm';

export type ScmRepositoriesState =
  'disconnected' | 'empty' | 'error' | 'loading' | 'ready' | 'unconfigured';

export type ScmRepositoriesData = Awaited<ReturnType<typeof scmService.listRepositories>>;

/**
 * Which of the picker's states a listing puts it in, kept apart from the
 * request so each state maps to the one action that resolves it.
 *
 * A Personal access token answers with `installations: 0` and is connected all
 * the same, so only an App with nothing installed is `disconnected`.
 * `unconfigured` means the deployment has neither channel — not "no App" — and
 * is the only state whose copy may not promise a connection.
 */
export const getScmRepositoriesState = (
  data: ScmRepositoriesData | undefined,
  hasError: boolean,
): ScmRepositoriesState => {
  if (!data) return hasError ? 'error' : 'loading';
  if (!data.configured) return 'unconfigured';
  if (data.source === 'app' && data.installations === 0) return 'disconnected';
  return data.repositories.length === 0 ? 'empty' : 'ready';
};

/**
 * Repositories the scope can read: through the connected GitHub App
 * installations, or through the caller's Personal access token when the App
 * has nothing to read. `source` says which one answered and `login` names the
 * token's GitHub account, so the picker can show where the list comes from.
 * A failed refresh keeps the list already loaded rather than replacing it with
 * an error.
 */
export const useScmRepositories = () => {
  const workspaceId = useActiveWorkspaceId();
  const swr = useSWR(scmKeys.repositories(workspaceId), () => scmService.listRepositories(), {
    revalidateOnFocus: false,
  });

  return {
    error: swr.error,
    isValidating: swr.isValidating,
    login: swr.data?.login ?? null,
    repositories: swr.data?.repositories,
    retry: () => swr.mutate(),
    source: swr.data?.source,
    state: getScmRepositoriesState(swr.data, Boolean(swr.error)),
    truncated: swr.data?.truncated ?? false,
  };
};
