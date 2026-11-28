/**
 * Phase 6 — production-grade in-memory sliding-window rate limiter.
 * Zero external dependencies; all state is process-local.
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export class SlidingWindowRateLimiter {
  private readonly entries = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string): RateLimitResult {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    let timestamps = this.entries.get(key) ?? [];
    timestamps = timestamps.filter((ts) => ts > cutoff);
    if (timestamps.length >= this.max) {
      this.entries.set(key, timestamps);
      const oldest = timestamps[0]!;
      return { allowed: false, remaining: 0, retryAfterMs: Math.max(0, oldest + this.windowMs - now) };
    }
    timestamps.push(now);
    this.entries.set(key, timestamps);
    return { allowed: true, remaining: this.max - timestamps.length, retryAfterMs: 0 };
  }

  reset(): void {
    this.entries.clear();
  }
}
