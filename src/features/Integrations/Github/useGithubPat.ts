import { integrationActions, integrationSelectors, useIntegrationStore } from '@/store/integration';

/**
 * The Personal access token connection, read once and shared by the connector
 * page and the overview card.
 *
 * `isInitialLoading` waits for a server answer: a memory replica holds nothing
 * on a cold start, and painting "not connected" before the first answer would
 * show a connected user the connect form for a frame.
 */
export const useGithubPat = () => {
  const flags = integrationActions.useFetchGithubPat();
  const status = useIntegrationStore(integrationSelectors.githubPat);

  return {
    connected: !!status?.connected,
    data: status,
    error: flags.error,
    isInitialLoading: !status,
    login: status?.login ?? null,
  };
};
