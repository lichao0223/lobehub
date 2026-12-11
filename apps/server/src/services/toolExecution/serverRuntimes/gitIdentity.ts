import type { LobeChatDatabase } from '@lobechat/database';

import { UserModel } from '@/database/models/user';

export interface GitIdentitySource {
  email?: string | null;
  fullName?: string | null;
  username?: string | null;
}

/**
 * Domain for the synthetic address of a caller who has no email on file. Git
 * requires a syntactically valid address to make a commit at all, and the
 * commit must stay attributable: the local part carries the username, so
 * `git log` still names the person even when their profile has no email.
 */
export const GIT_IDENTITY_NOREPLY_DOMAIN = 'users.noreply.lobehub';

const localPart = (value: string | null | undefined): string => {
  const cleaned = (value ?? '')
    .trim()
    .toLowerCase()
    .replaceAll(/[^\w.+-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  return cleaned || 'lobehub';
};

/**
 * The commit identity of the person who started the run, as git environment
 * variables.
 *
 * Deliberately the CALLER, never the device owner: a machine shared into a
 * workspace is used by several members, and a commit made there must say who
 * made it. This is also why the values are injected as environment variables
 * instead of git config: nothing is written to the device, so no member's
 * identity survives on a machine another member uses later.
 *
 * Precedence matches the profile the product shows: `full_name`, then
 * `username`; the email falls back to a username-derived noreply address so
 * `git commit` never fails with "Please tell me who you are".
 */
export const buildGitIdentityEnv = (user: GitIdentitySource): Record<string, string> => {
  const name = user.fullName?.trim() || user.username?.trim() || 'LobeHub';
  const email = user.email?.trim() || `${localPart(user.username)}@${GIT_IDENTITY_NOREPLY_DOMAIN}`;

  return {
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_NAME: name,
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_NAME: name,
  };
};

/**
 * Resolve the run caller's git identity once. Returns `undefined` when the
 * server has no database handle, the caller row is gone, or the lookup fails —
 * the command then runs exactly as before rather than being blocked on an
 * identity lookup. The commit identity is a convenience for the child `git`;
 * a broken profile read must never make an otherwise valid command fail.
 */
export const resolveGitIdentityEnv = async (
  db: LobeChatDatabase | undefined,
  userId: string,
): Promise<Record<string, string> | undefined> => {
  if (!db) return undefined;
  try {
    const user = await UserModel.findById(db, userId);
    return user ? buildGitIdentityEnv(user) : undefined;
  } catch (error) {
    console.warn('[gitIdentity] could not resolve the caller identity', error);
    return undefined;
  }
};
