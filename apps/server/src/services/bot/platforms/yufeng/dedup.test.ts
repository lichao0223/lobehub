import { describe, expect, it } from 'vitest';

import { YufengEventDeduper } from './dedup';

const HOUR = 60 * 60 * 1000;

describe('YufengEventDeduper', () => {
  it('claims an event once, ignores retries within the window', () => {
    const deduper = new YufengEventDeduper();
    expect(deduper.claim('bot-1', 'evt-1', 0)).toBe(true);
    expect(deduper.claim('bot-1', 'evt-1', 1)).toBe(false);
    // 同 event_id 在别的 bot 上互不影响（去重键是 bot_id + event_id）。
    expect(deduper.claim('bot-2', 'evt-1', 1)).toBe(true);
  });

  it('forgets events after the 24h TTL', () => {
    const deduper = new YufengEventDeduper();
    expect(deduper.claim('bot-1', 'evt-1', 0)).toBe(true);
    // 窗口是开区间：24h 整点仍未过期，24h+1ms 过期（sweep 删除后可再次 claim）。
    expect(deduper.claim('bot-1', 'evt-1', 24 * HOUR - 1)).toBe(false);
    expect(deduper.claim('bot-1', 'evt-1', 24 * HOUR)).toBe(false);
    expect(deduper.claim('bot-1', 'evt-1', 24 * HOUR + 1)).toBe(true);
  });

  it('caps memory by evicting the oldest keys', () => {
    const deduper = new YufengEventDeduper();
    const base = 1000;
    for (let i = 0; i < 100_000; i++) {
      expect(deduper.claim('bot-1', `evt-${i}`, base)).toBe(true);
    }
    // 第 100001 条触发淘汰最旧的一条（evt-0）。
    expect(deduper.claim('bot-1', 'evt-extra', base)).toBe(true);
    expect(deduper.claim('bot-1', 'evt-0', base + 1)).toBe(true);
    // 近期事件仍在窗口内，继续去重。
    expect(deduper.claim('bot-1', 'evt-99999', base + 1)).toBe(false);
  });
});
