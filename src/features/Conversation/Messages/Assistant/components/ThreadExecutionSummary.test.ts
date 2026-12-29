import { ThreadStatus } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { getThreadExecutionStepCount, shouldRecoverMention } from './ThreadExecutionSummary';

describe('getThreadExecutionStepCount', () => {
  it('shows one execution step before tool-call totals settle', () => {
    expect(getThreadExecutionStepCount()).toBe(1);
  });

  it('counts each tool call plus the final response step', () => {
    expect(getThreadExecutionStepCount(2)).toBe(3);
  });
});

it('only resumes observation of a missing reply for an active direct mention', () => {
  const thread = { status: ThreadStatus.Processing, metadata: { operationId: 'op' } };
  expect(shouldRecoverMention(thread, true)).toBe(true);
  expect(shouldRecoverMention(thread, false)).toBe(false);
  expect(shouldRecoverMention({ ...thread, status: ThreadStatus.Completed }, true)).toBe(false);
  expect(shouldRecoverMention({ ...thread, metadata: { sourceToolCallId: 'call' } }, true)).toBe(
    false,
  );
});
