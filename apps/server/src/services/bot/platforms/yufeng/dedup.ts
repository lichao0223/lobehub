/**
 * 入站事件去重：按 `botId + event_id` 维护 24h TTL 窗口（v6 A1 规则 1）。
 *
 * v6 允许 Redis / 内存均可：重启丢窗口的后果只是极少量事件被重复处理一次，
 * 下游按 message id 幂等。这里用内存 Map（ ponytail: 单进程 24h 窗口；
 * 多实例要全局去重时换 SET NX EX，见 BotMessageRouter 的 reconcile cooldown）。
 */
const DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
/** 清理扫描间隔：窗口内事件量级很小，一把扫全表足够。 */
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
/** 内存上限：超过后按插入顺序淘汰最旧条目（单个 key 的过期判定不变）。 */
const MAX_TRACKED_EVENTS = 100_000;

export class YufengEventDeduper {
  private seen = new Map<string, number>();
  // 0 让构造后的第一次 claim 先做一轮 sweep，时间基准与调用方传入的 now 一致。
  private lastSweep = 0;

  /** 记一笔并返回是否首次出现；重复返回 false（调用方照常回 200）。 */
  claim(botId: string, eventId: string, now = Date.now()): boolean {
    this.sweep(now);
    const key = `${botId}:${eventId}`;
    // 过期判定在 claim 本身，不依赖 sweep 节拍；sweep 只负责回收内存。
    const at = this.seen.get(key);
    if (at !== undefined && now - at <= DEDUP_TTL_MS) return false;
    this.seen.set(key, now);
    // ponytail: 进程内内存有界；超过上限淘汰最旧的 key，极老事件可能被判为新事件
    // （下游按 message id 幂等）。多实例/严格去重时换 Redis SET NX EX。
    if (this.seen.size > MAX_TRACKED_EVENTS) {
      for (const oldest of this.seen.keys()) {
        if (this.seen.size <= MAX_TRACKED_EVENTS) break;
        this.seen.delete(oldest);
      }
    }
    return true;
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < SWEEP_INTERVAL_MS) return;
    this.lastSweep = now;
    for (const [key, at] of this.seen) {
      if (now - at > DEDUP_TTL_MS) this.seen.delete(key);
    }
  }
}
