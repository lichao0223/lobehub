import { describe, expect, it } from 'vitest';

import {
  normalizeTfsCollection,
  parseTfsRepository,
  shortTfsBranch,
  tfsTaskboardUrl,
  tfsWorkItemUrl,
} from './tfs';

describe('TFS URL helpers', () => {
  const collection = 'http://dev.tellhowsoft.com/DefaultCollection';
  it('canonicalizes a repository and strips the branch ref', () => {
    expect(
      parseTfsRepository(`${collection}/RSMP/cloud-admin-ui/../_git/cloud-admin-ui`),
    ).toBeNull();
    expect(parseTfsRepository(`${collection}/RSMP/_git/cloud-admin-ui/`, collection)).toMatchObject(
      {
        project: 'RSMP',
        name: 'cloud-admin-ui',
        fullName: 'RSMP/cloud-admin-ui',
        url: `${collection}/RSMP/_git/cloud-admin-ui`,
      },
    );
    expect(shortTfsBranch('refs/heads/master')).toBe('master');
  });
  it('rejects credentials, query strings, fragments and another collection', () => {
    expect(normalizeTfsCollection(`${collection}/`)).toBe(collection);
    expect(
      parseTfsRepository(`http://user:pass@dev.tellhowsoft.com/DefaultCollection/RSMP/_git/x`),
    ).toBeNull();
    expect(parseTfsRepository(`${collection}/RSMP/_git/x?token=secret`)).toBeNull();
    expect(parseTfsRepository(`${collection}/RSMP/_git/x#readme`)).toBeNull();
    expect(parseTfsRepository('http://other/DefaultCollection/RSMP/_git/x', collection)).toBeNull();
  });
  it('rejects encoded path traversal and unsupported collection URLs', () => {
    expect(parseTfsRepository(`${collection}/RSMP%2F..%2Fother/_git/x`, collection)).toBeNull();
    expect(() => normalizeTfsCollection(`${collection}//`)).toThrow();
    expect(() => normalizeTfsCollection('ftp://dev.tellhowsoft.com/DefaultCollection')).toThrow();
  });
});

describe('tfsWorkItemUrl', () => {
  const collection = 'http://dev.tellhowsoft.com/DefaultCollection';

  it('addresses the work item edit page of one project', () => {
    expect(tfsWorkItemUrl(collection, 'RSMP', 1688123)).toBe(
      `${collection}/RSMP/_workitems/edit/1688123`,
    );
  });

  it('normalizes a collection URL that still carries its trailing slash', () => {
    expect(tfsWorkItemUrl(`${collection}/`, 'RSMP', 1)).toBe(
      `${collection}/RSMP/_workitems/edit/1`,
    );
  });

  it('encodes a project name that needs it, and rejects a path separator', () => {
    expect(tfsWorkItemUrl(collection, '我的 项目', 1)).toBe(
      `${collection}/%E6%88%91%E7%9A%84%20%E9%A1%B9%E7%9B%AE/_workitems/edit/1`,
    );
    // A segment carrying `/` or `\` would address another project, not this one.
    expect(tfsWorkItemUrl(collection, 'RSMP/sub', 1)).toBeUndefined();
    expect(tfsWorkItemUrl(collection, 'RSMP\\sub', 1)).toBeUndefined();
    expect(tfsWorkItemUrl(collection, '..', 1)).toBeUndefined();
    expect(tfsWorkItemUrl(collection, '   ', 1)).toBeUndefined();
  });

  it('refuses an id that is not a positive integer', () => {
    expect(tfsWorkItemUrl(collection, 'RSMP', 0)).toBeUndefined();
    expect(tfsWorkItemUrl(collection, 'RSMP', -3)).toBeUndefined();
    expect(tfsWorkItemUrl(collection, 'RSMP', 1.5)).toBeUndefined();
  });

  it('renders no link for a collection URL this build cannot parse', () => {
    // Better no link than one that drops the person on a 404.
    expect(tfsWorkItemUrl('', 'RSMP', 1)).toBeUndefined();
    expect(tfsWorkItemUrl('not-a-url', 'RSMP', 1)).toBeUndefined();
    expect(tfsWorkItemUrl('http://user:pass@host/Collection', 'RSMP', 1)).toBeUndefined();
  });
});

describe('tfsTaskboardUrl', () => {
  const collection = 'http://dev.tellhowsoft.com/DefaultCollection';
  const board = `${collection}/RSMP/_sprints/taskboard/RSMP`;

  it('addresses the sprint taskboard card of one work item', () => {
    // The shape the sprint view links to, with that card opened. The iteration
    // path carries its root project level, so `RSMP\迭代24` lands as two segments.
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\迭代24-2026', 1688123)).toBe(
      `${board}/RSMP/${encodeURIComponent('迭代24-2026')}?workitem=1688123`,
    );
  });

  it('escapes each level of the iteration path on its own', () => {
    // A level may contain a space; the `\` between levels becomes `/`.
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\迭代24-2026\\Sprint 1', 5)).toBe(
      `${board}/RSMP/${encodeURIComponent('迭代24-2026')}/Sprint%201?workitem=5`,
    );
  });

  it('normalizes a collection URL that still carries its trailing slash', () => {
    expect(tfsTaskboardUrl(`${collection}/`, 'RSMP', 'RSMP\\S1', 1)).toBe(
      `${board}/RSMP/S1?workitem=1`,
    );
  });

  it('refuses an iteration path it cannot address', () => {
    // An empty or dot level would address a different board, so no link at all.
    expect(tfsTaskboardUrl(collection, 'RSMP', '', 1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\', 1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\\\S1', 1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\..', 1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\S1/sub', 1)).toBeUndefined();
  });

  it('refuses an id that is not a positive integer', () => {
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\S1', 0)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\S1', -1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, 'RSMP', 'RSMP\\S1', 2.5)).toBeUndefined();
  });

  it('renders no link for a project or collection this build cannot parse', () => {
    expect(tfsTaskboardUrl(collection, 'RSMP/sub', 'RSMP\\S1', 1)).toBeUndefined();
    expect(tfsTaskboardUrl(collection, '', 'RSMP\\S1', 1)).toBeUndefined();
    expect(tfsTaskboardUrl('not-a-url', 'RSMP', 'RSMP\\S1', 1)).toBeUndefined();
    expect(
      tfsTaskboardUrl('http://user:pass@host/Collection', 'RSMP', 'RSMP\\S1', 1),
    ).toBeUndefined();
  });
});
