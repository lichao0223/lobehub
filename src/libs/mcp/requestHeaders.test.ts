import { describe, expect, it } from 'vitest';

import { resolveRequestHeaders, YF_EXTERNAL_USER_ID_PLACEHOLDER } from './requestHeaders';

describe('resolveRequestHeaders', () => {
  it('replaces $[yf-userId] with the external user id', () => {
    expect(
      resolveRequestHeaders(
        { 'X-OD-Actor-User-Id': '$[yf-userId]' },
        { externalUserId: '30505607882985485e17' },
      ),
    ).toEqual({ 'X-OD-Actor-User-Id': '30505607882985485e17' });
  });

  it('leaves plain values untouched', () => {
    expect(
      resolveRequestHeaders(
        { 'X-Static': 'abc', 'X-Nested': 'id-$[yf-userId]-x' },
        { externalUserId: 'u-1' },
      ),
    ).toEqual({ 'X-Nested': 'id-u-1-x', 'X-Static': 'abc' });
  });

  it('keeps the placeholder when externalUserId is missing', () => {
    const headers = { 'X-OD-Actor-User-Id': '$[yf-userId]' };

    expect(resolveRequestHeaders(headers, {})).toEqual(headers);
    expect(resolveRequestHeaders(headers, { externalUserId: '' })).toEqual(headers);
    expect(resolveRequestHeaders(headers, { externalUserId: '   ' })).toEqual(headers);
    expect(resolveRequestHeaders(headers)).toEqual(headers);
  });

  it('returns undefined for empty or missing headers', () => {
    expect(resolveRequestHeaders(undefined, { externalUserId: 'u-1' })).toBeUndefined();
    expect(resolveRequestHeaders(null, { externalUserId: 'u-1' })).toBeUndefined();
    expect(resolveRequestHeaders({}, { externalUserId: 'u-1' })).toBeUndefined();
  });

  it('replaces every occurrence, including repeated placeholders in one value', () => {
    expect(
      resolveRequestHeaders(
        { 'X-A': '$[yf-userId]/$[yf-userId]', 'X-B': '$[yf-userId]' },
        { externalUserId: 'ext-7' },
      ),
    ).toEqual({ 'X-A': 'ext-7/ext-7', 'X-B': 'ext-7' });
    expect(YF_EXTERNAL_USER_ID_PLACEHOLDER).toBe('$[yf-userId]');
  });

  it('does not mutate the stored template object', () => {
    const template = { 'X-OD-Actor-User-Id': '$[yf-userId]' };

    resolveRequestHeaders(template, { externalUserId: 'u-1' });

    expect(template).toEqual({ 'X-OD-Actor-User-Id': '$[yf-userId]' });
  });

  it('drops non-string values and returns undefined when none remain', () => {
    expect(
      resolveRequestHeaders({ 'X-Bad': 1 as never }, { externalUserId: 'u-1' }),
    ).toBeUndefined();
    expect(
      resolveRequestHeaders(
        { 'X-Bad': 1 as never, 'X-Ok': '$[yf-userId]' },
        { externalUserId: 'u-1' },
      ),
    ).toEqual({ 'X-Ok': 'u-1' });
  });

  it('ignores non-record headers and non-string externalUserId', () => {
    expect(resolveRequestHeaders('X: 1' as never, { externalUserId: 'u-1' })).toBeUndefined();
    expect(
      resolveRequestHeaders(['$[yf-userId]'] as never, { externalUserId: 'u-1' }),
    ).toBeUndefined();
    expect(
      resolveRequestHeaders(
        { 'X-OD-Actor-User-Id': '$[yf-userId]' },
        { externalUserId: 123 as never },
      ),
    ).toEqual({ 'X-OD-Actor-User-Id': '$[yf-userId]' });
  });

  it('treats replacement text literally (externalUserId with $ patterns)', () => {
    expect(
      resolveRequestHeaders({ 'X-A': 'a-$[yf-userId]-b' }, { externalUserId: 'b$&c' }),
    ).toEqual({ 'X-A': 'a-b$&c-b' });
  });
});
