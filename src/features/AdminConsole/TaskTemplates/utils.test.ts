import { describe, expect, it } from 'vitest';

import { emptyDraft, identifierFor, parseSimpleCron, toUpdateItem } from './utils';

describe('parseSimpleCron', () => {
  it('reads a daily time', () => {
    expect(parseSimpleCron('0 9 * * *')).toEqual({ hour: 9, minute: 0 });
  });

  it('reads a weekday list', () => {
    expect(parseSimpleCron('30 8 * * 1,3')).toEqual({
      hour: 8,
      minute: 30,
      weekdays: [1, 3],
    });
  });

  it('leaves anything it does not word to the raw pattern', () => {
    // Hour steps are valid for the scheduler but not worded by the list column.
    expect(parseSimpleCron('*/30 * * * *')).toBeUndefined();
    expect(parseSimpleCron('0 9 1 * *')).toBeUndefined();
    expect(parseSimpleCron('0 9 * * 7')).toBeUndefined();
    expect(parseSimpleCron('not a cron')).toBeUndefined();
  });
});

describe('identifierFor', () => {
  it('derives a new row identifier from its title', () => {
    const draft = { ...emptyDraft(), title: 'Morning Inbox Digest' };
    expect(identifierFor(draft, [draft])).toBe('morning-inbox-digest');
  });

  it('numbers a title collision instead of failing the save', () => {
    const first = { ...emptyDraft(), identifier: 'weekly-report' };
    const second = { ...emptyDraft(), title: 'Weekly report' };
    expect(identifierFor(second, [first, second])).toBe('weekly-report-2');
  });

  it('keeps the stored identifier of an existing row', () => {
    const stored = { ...emptyDraft(), id: 3, identifier: 'kept', title: 'Renamed' };
    expect(identifierFor(stored, [stored])).toBe('kept');
  });
});

describe('toUpdateItem', () => {
  it('omits the id of a new row so the server assigns it', () => {
    const draft = { ...emptyDraft(), description: ' d ', title: 'T' };
    expect(toUpdateItem(draft, [draft])).toMatchObject({ description: 'd', title: 'T' });
    expect(toUpdateItem(draft, [draft])).not.toHaveProperty('id');
  });

  it('sends the id of a stored row back', () => {
    const stored = { ...emptyDraft(), id: 3, identifier: 'kept', title: 'T' };
    expect(toUpdateItem(stored, [stored])).toMatchObject({ id: 3, identifier: 'kept' });
  });
});
