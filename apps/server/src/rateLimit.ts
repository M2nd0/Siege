/**
 * Per-connection message rate limiting (TECH_PLAN §8.2): messages above the limit are dropped;
 * more than `kickFactor` × the limit for `kickSeconds` in a row disconnects the client.
 */
import { NET } from '@siege/shared';

export type LimitedType = keyof typeof NET.rateLimits;
export type RateVerdict = 'ok' | 'drop' | 'kick';

interface Window {
  start: number;
  count: number;
  /** Consecutive full seconds above `kickFactor × limit`. */
  over: number;
}

export class RateLimiter {
  private readonly windows = new Map<LimitedType, Window>();

  check(type: LimitedType, nowMs: number): RateVerdict {
    const limit = NET.rateLimits[type];
    let w = this.windows.get(type);
    if (!w) {
      w = { start: nowMs, count: 0, over: 0 };
      this.windows.set(type, w);
    }
    if (nowMs - w.start >= 1000) {
      const skipped = nowMs - w.start >= 2000;
      w.over = !skipped && w.count > limit * NET.kickFactor ? w.over + 1 : 0;
      w.start = nowMs;
      w.count = 0;
    }
    w.count++;
    if (w.over + 1 >= NET.kickSeconds && w.count > limit * NET.kickFactor) return 'kick';
    return w.count > limit ? 'drop' : 'ok';
  }
}
