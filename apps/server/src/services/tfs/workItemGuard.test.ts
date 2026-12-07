import { describe, expect, it } from 'vitest';

import { assertWiql, tfsSegment, WIQL_MAX_LENGTH } from './workItemGuard';

const padded = (length: number) => {
  const head = `SELECT [System.Id] FROM WorkItems WHERE [System.Title] = '`;
  const tail = `'`;
  return head + 'x'.repeat(length - head.length - tail.length) + tail;
};

describe('WIQL guard', () => {
  it('accepts a single SELECT, including leading whitespace and lowercase', () => {
    expect(() => assertWiql('SELECT [System.Id] FROM WorkItems')).not.toThrow();
    expect(() => assertWiql('\n  select [System.Id] from WorkItems')).not.toThrow();
  });

  it.each([
    ['a non-SELECT statement', 'DELETE FROM WorkItems'],
    ['a second statement', 'SELECT [System.Id] FROM WorkItems; SELECT 1'],
    ['a line comment', 'SELECT [System.Id] FROM WorkItems -- trailing'],
    ['a block comment', 'SELECT [System.Id] /* injected */ FROM WorkItems'],
  ])('rejects %s', (_label, wiql) => {
    expect(() => assertWiql(wiql)).toThrow('WIQL_REJECTED');
  });

  it('allows exactly the maximum length and rejects one character more', () => {
    expect(() => assertWiql(padded(WIQL_MAX_LENGTH))).not.toThrow();
    expect(() => assertWiql(padded(WIQL_MAX_LENGTH + 1))).toThrow('WIQL_REJECTED');
  });
});

describe('tfsSegment', () => {
  it('trims a plain name and rejects path traversal or separators', () => {
    expect(tfsSegment.parse(' Demand ')).toBe('Demand');
    for (const bad of ['', ' ', '.', '..', 'a/b', 'a\\b', 'a\nb'])
      expect(tfsSegment.safeParse(bad).success).toBe(false);
  });
});
