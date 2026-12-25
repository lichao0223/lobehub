// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { withExternalUserIdFallback } from './connectorExternalUserId';

const dbQuery = vi.fn();
const db = {
  select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: dbQuery })) })) })),
} as any;

beforeEach(() => {
  dbQuery.mockReset();
});

describe('withExternalUserIdFallback', () => {
  it('passes through empty / non-object metadata untouched', async () => {
    expect(await withExternalUserIdFallback(db, 'u1', undefined)).toBeUndefined();
    expect(await withExternalUserIdFallback(db, 'u1', null)).toBeNull();
    expect(await withExternalUserIdFallback(db, 'u1', { other: 1 })).toEqual({ other: 1 });
    expect(db.select).not.toHaveBeenCalled();
  });

  it('passes through headers without the placeholder untouched', async () => {
    const meta = { customHeaders: { 'X-A': 'real-id' } };
    expect(await withExternalUserIdFallback(db, 'u1', meta)).toBe(meta);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('keeps an existing externalUserId without querying', async () => {
    const meta = {
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      externalUserId: 'already-here',
    };
    expect(await withExternalUserIdFallback(db, 'u1', meta)).toBe(meta);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('ignores a blank externalUserId and fills from the SSO account', async () => {
    dbQuery.mockResolvedValue([{ accountId: '7477730880005034e17' }]);
    const result = await withExternalUserIdFallback(db, 'u1', {
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      externalUserId: '  ',
    });
    expect(dbQuery).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      externalUserId: '7477730880005034e17',
    });
  });

  it('fills externalUserId from the caller tellhow-sso account', async () => {
    dbQuery.mockResolvedValue([{ accountId: 'ext-1' }]);
    const result = await withExternalUserIdFallback(db, 'u1', {
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
    });
    expect(dbQuery).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      externalUserId: 'ext-1',
    });
  });

  it('detects the placeholder among mixed value types', async () => {
    dbQuery.mockResolvedValue([{ accountId: 'ext-2' }]);
    const result = await withExternalUserIdFallback(db, 'u1', {
      customHeaders: { 'X-A': 1, 'X-OD-Actor-User-Id': 'prefix-$[yf-userId]-suffix' },
    });
    expect(result).toMatchObject({ externalUserId: 'ext-2' });
  });

  it('keeps the placeholder untouched without an SSO account', async () => {
    dbQuery.mockResolvedValue([]);
    const meta = { customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' } };
    expect(await withExternalUserIdFallback(db, 'u1', meta)).toBe(meta);
  });
});
