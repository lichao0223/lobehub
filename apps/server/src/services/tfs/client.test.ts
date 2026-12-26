import { afterEach, describe, expect, it, vi } from 'vitest';

import { TfsClient } from './client';
import { requestTfs, TfsRequestError } from './transport';

// The real error class stays: its message is what a caller sees for a TFS 400.
vi.mock('./transport', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requestTfs: vi.fn(),
}));

const client = new TfsClient('https://tfs.example.com/Collection', {
  authType: 'pat',
  secret: 'test-only-token',
  username: '',
});
const json = (data: unknown, continuation?: string) => ({
  body: Buffer.from(JSON.stringify(data)),
  continuation,
});
afterEach(() => vi.resetAllMocks());

describe('TFS read results', () => {
  it('preserves branch pagination and normalizes Git branch refs', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({ value: [{ name: 'refs/heads/feature/a' }] }, 'next'),
    );
    await expect(client.branches('Project', 'repo')).resolves.toEqual({
      items: [{ name: 'feature/a' }],
      next: 'next',
    });
  });

  it('distinguishes missing checks from checks that could not be read', async () => {
    vi.mocked(requestTfs).mockImplementation(async (_base, _credentials, path) => {
      if (path.endsWith('/statuses')) throw new Error('forbidden');
      if (path.endsWith('/1'))
        return json({
          status: 'active',
          repository: { project: { id: 'project-id', name: 'Project' } },
        });
      return json({ value: [] });
    });
    const failed = await client.detail('Project', 'prs', 1, 'repo');
    expect(failed.items.map((r) => r.id)).toContain('checks-unavailable');
    expect(failed.items.map((r) => r.id)).not.toContain('no-checks');
    vi.mocked(requestTfs).mockImplementation(async (_base, _credentials, path) =>
      path.endsWith('/1')
        ? json({ status: 'active', repository: { project: { id: 'project-id', name: 'Project' } } })
        : json({ value: [] }),
    );
    const empty = await client.detail('Project', 'prs', 1, 'repo');
    expect(empty.items.map((r) => r.id)).toContain('no-checks');
    expect(empty.items.every((r) => r.state !== 'succeeded')).toBe(true);
  });

  it('does not treat a completed failed build as successful', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({
        records: [{ id: 'job', name: 'Test', result: 'failed', state: 'completed', type: 'Job' }],
      }),
    );
    expect((await client.detail('Project', 'builds', 1)).items[0].state).toBe('failed');
  });

  it('rejects TFVC paths outside the project before requesting a file', async () => {
    for (const path of [
      '$/Other/file',
      '$/Project/../Other/file',
      '$/Project/a\\b',
      '$/Project/a\0b',
    ])
      await expect(client.tfvcFile('Project', path, 10)).rejects.toThrow('TFS_INVALID_TFVC_PATH');
    expect(requestTfs).not.toHaveBeenCalled();
  });

  it('bounds build logs to one hundred returned lines', async () => {
    vi.mocked(requestTfs).mockResolvedValue({
      body: Buffer.from(Array.from({ length: 200 }, (_, i) => String(i)).join('\n')),
    });
    expect((await client.log('Project', 1, 1, 0)).split('\n')).toHaveLength(100);
  });
});

const pr = (overrides: Record<string, unknown> = {}) => ({
  pullRequestId: 807159,
  codeReviewId: 807100,
  status: 'active',
  title: 'TFS 建 PR',
  sourceRefName: 'refs/heads/fix/tfs-create-pr',
  targetRefName: 'refs/heads/master',
  ...overrides,
});

const input = {
  description: 'body',
  project: 'Contoso',
  repository: 'Contoso-web',
  sourceBranch: 'fix/tfs-create-pr',
  targetBranch: 'master',
  title: 'TFS 建 PR',
};

describe('TfsClient.createPullRequest', () => {
  it('rejects a missing title before any request', async () => {
    await expect(client.createPullRequest({ ...input, title: '  ' })).rejects.toThrow(
      'TFS_INVALID_INPUT: title is required',
    );
    expect(requestTfs).not.toHaveBeenCalled();
  });

  it('rejects a missing source or target branch instead of falling back', async () => {
    for (const patch of [{ sourceBranch: '' }, { targetBranch: '' }])
      await expect(client.createPullRequest({ ...input, ...patch })).rejects.toThrow(
        'TFS_INVALID_INPUT',
      );
    expect(requestTfs).not.toHaveBeenCalled();
  });

  it('creates with refs/heads prefixes and returns the singular pullrequest link', async () => {
    vi.mocked(requestTfs).mockImplementation(async (_base, _credentials, _path, query) =>
      query?.['searchCriteria.status'] ? json({ value: [] }) : json(pr()),
    );
    const result = await client.createPullRequest(input);

    expect(result).toMatchObject({
      existing: false,
      pullRequestId: 807159,
      sourceRefName: 'refs/heads/fix/tfs-create-pr',
      status: 'active',
      targetRefName: 'refs/heads/master',
    });
    expect(result.url).toBe(
      'https://tfs.example.com/Collection/Contoso/_git/Contoso-web/pullrequest/807159',
    );
    expect(result.url).not.toContain('pullrequests/');
    expect(result.url).not.toContain('807100');

    const [, , , query, , write] = vi.mocked(requestTfs).mock.calls[1];
    expect(query?.['searchCriteria.status']).toBeUndefined();
    expect(JSON.parse(write!.body)).toEqual({
      description: 'body',
      sourceRefName: 'refs/heads/fix/tfs-create-pr',
      targetRefName: 'refs/heads/master',
      title: 'TFS 建 PR',
    });
    expect(write!.contentType).toBe('application/json');
  });

  it('returns the existing active PR instead of creating a duplicate', async () => {
    vi.mocked(requestTfs).mockResolvedValue(json({ value: [pr()] }));
    const result = await client.createPullRequest(input);

    expect(result).toMatchObject({ duplicates: 1, existing: true, pullRequestId: 807159 });
    expect(requestTfs).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requestTfs).mock.calls[0][3]).toMatchObject({
      'searchCriteria.sourceRefName': 'refs/heads/fix/tfs-create-pr',
      'searchCriteria.status': 'active',
      'searchCriteria.targetRefName': 'refs/heads/master',
    });
  });

  it('returns the newest when several active PRs link the branches', async () => {
    vi.mocked(requestTfs).mockResolvedValue(
      json({ value: [pr({ pullRequestId: 807153 }), pr({ pullRequestId: 807159 })] }),
    );
    await expect(client.createPullRequest(input)).resolves.toMatchObject({
      duplicates: 2,
      existing: true,
      pullRequestId: 807159,
    });
  });

  it('surfaces a TFS 400 as a readable request error', async () => {
    vi.mocked(requestTfs).mockImplementation(async (_base, _credentials, _path, query) => {
      if (query?.['searchCriteria.status']) return json({ value: [] });
      throw new TfsRequestError(
        400,
        'TF401398: 无法激活拉取请求，因为源分支和/或目标分支不再存在，或者请求的引用不是分支',
      );
    });
    await expect(client.createPullRequest(input)).rejects.toThrow(
      'TFS_REQUEST_FAILED (HTTP 400): TF401398',
    );
  });
});
