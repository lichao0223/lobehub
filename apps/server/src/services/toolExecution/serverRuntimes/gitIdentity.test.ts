import { describe, expect, it } from 'vitest';

import { buildGitIdentityEnv, GIT_IDENTITY_NOREPLY_DOMAIN } from './gitIdentity';

describe('buildGitIdentityEnv', () => {
  it('uses the caller’s profile name and email for both git identities', () => {
    expect(
      buildGitIdentityEnv({ email: 'yanfei@example.com', fullName: '晏斐', username: 'yanfei' }),
    ).toEqual({
      GIT_AUTHOR_EMAIL: 'yanfei@example.com',
      GIT_AUTHOR_NAME: '晏斐',
      GIT_COMMITTER_EMAIL: 'yanfei@example.com',
      GIT_COMMITTER_NAME: '晏斐',
    });
  });

  it('falls back to the username when the profile has no full name or email', () => {
    expect(buildGitIdentityEnv({ username: 'yanfei' })).toEqual({
      GIT_AUTHOR_EMAIL: `yanfei@${GIT_IDENTITY_NOREPLY_DOMAIN}`,
      GIT_AUTHOR_NAME: 'yanfei',
      GIT_COMMITTER_EMAIL: `yanfei@${GIT_IDENTITY_NOREPLY_DOMAIN}`,
      GIT_COMMITTER_NAME: 'yanfei',
    });
  });

  it('still returns a commit-ready identity for an almost empty profile', () => {
    expect(buildGitIdentityEnv({})).toEqual({
      GIT_AUTHOR_EMAIL: `lobehub@${GIT_IDENTITY_NOREPLY_DOMAIN}`,
      GIT_AUTHOR_NAME: 'LobeHub',
      GIT_COMMITTER_EMAIL: `lobehub@${GIT_IDENTITY_NOREPLY_DOMAIN}`,
      GIT_COMMITTER_NAME: 'LobeHub',
    });
  });

  it('folds a spaced username into a valid address local part', () => {
    expect(buildGitIdentityEnv({ username: 'Yan Fei' }).GIT_AUTHOR_EMAIL).toBe(
      `yan-fei@${GIT_IDENTITY_NOREPLY_DOMAIN}`,
    );
  });
});
