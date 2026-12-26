import { lambdaClient } from '@/libs/trpc/client';

export interface GithubPatStatus {
  /** A Personal access token is stored for this user. */
  connected: boolean;
  /** The GitHub account the token belongs to. */
  login: string | null;
  /** When the stored token was last written (ISO), or null when not connected. */
  updatedAt: string | null;
}

/**
 * GitHub over a Personal access token — the path for deployments that cannot
 * host a GitHub App (no public callback address).
 *
 * `connect` verifies the token with GitHub before storing it, so a failure is
 * reported while the form is still open. Nothing here ever returns the token:
 * `status` is `{ connected, login, updatedAt }` and nothing else.
 */
class GithubPatService {
  connect = (token: string) => lambdaClient.githubPat.connect.mutate({ token });

  disconnect = () => lambdaClient.githubPat.disconnect.mutate();

  status = () => lambdaClient.githubPat.status.query();
}

export const githubPatService = new GithubPatService();
