const DEFAULT_MAX_TRACKED_KEYS = 10_000;

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys: number = DEFAULT_MAX_TRACKED_KEYS,
  ) {}

  allow(key: string, now: number = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key);

    if (existing) {
      // Refresh Map insertion order so active keys are not evicted before older ones.
      this.hits.delete(key);
    } else if (this.hits.size >= this.maxKeys) {
      const oldest = this.hits.entries().next().value;
      if (oldest && oldest[1].every((ts) => ts <= cutoff)) {
        this.forgetExpired(cutoff);
      }
      if (this.hits.size >= this.maxKeys && oldest) {
        this.hits.delete(oldest[0]);
      }
    }

    const recent = (existing ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  get trackedKeys(): number {
    return this.hits.size;
  }

  private forgetExpired(cutoff: number): void {
    for (const [key, timestamps] of this.hits) {
      if (timestamps.every((ts) => ts <= cutoff)) this.hits.delete(key);
    }
  }
}
