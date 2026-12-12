import { describe, expect, it, vi } from 'vitest';

import { getScmRepositoriesState, type ScmRepositoriesData } from './useScmRepositories';

vi.mock('swr', () => ({ default: () => ({ data: undefined }) }));
vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => 'workspace',
}));
vi.mock('@/libs/swr/keys', () => ({
  scmKeys: { repositories: () => ['scm-repositories', 'workspace'] },
}));
vi.mock('@/services/scm', () => ({ scmService: { listRepositories: vi.fn() } }));

const repository = {
  defaultBranch: 'main',
  description: null,
  fullName: 'acme/web',
  htmlUrl: 'https://github.com/acme/web',
  ownerAvatarUrl: null,
  private: false,
  pushedAt: null,
};

const listing = (overrides: Partial<ScmRepositoriesData> = {}): ScmRepositoriesData => ({
  configured: true,
  installations: 0,
  login: 'octocat',
  repositories: [],
  source: 'pat',
  truncated: false,
  ...overrides,
});

describe('getScmRepositoriesState', () => {
  it('keeps loading and failure apart from any listing', () => {
    expect(getScmRepositoriesState(undefined, false)).toBe('loading');
    expect(getScmRepositoriesState(undefined, true)).toBe('error');
  });

  it('is unconfigured only when neither the App nor a token can answer', () => {
    expect(getScmRepositoriesState(listing({ configured: false, login: null }), false)).toBe(
      'unconfigured',
    );
  });

  it('treats a token listing with no installations as connected', () => {
    expect(getScmRepositoriesState(listing({ repositories: [repository] }), false)).toBe('ready');
    expect(getScmRepositoriesState(listing(), false)).toBe('empty');
  });

  it('keeps an installable App with nothing installed disconnected', () => {
    expect(
      getScmRepositoriesState(
        listing({ installations: 0, login: null, repositories: [], source: 'app' }),
        false,
      ),
    ).toBe('disconnected');
  });

  it('reads an installed App with no repositories as empty', () => {
    expect(
      getScmRepositoriesState(
        listing({ installations: 1, login: null, repositories: [], source: 'app' }),
        false,
      ),
    ).toBe('empty');
    expect(
      getScmRepositoriesState(
        listing({ installations: 1, login: null, repositories: [repository], source: 'app' }),
        false,
      ),
    ).toBe('ready');
  });
});
