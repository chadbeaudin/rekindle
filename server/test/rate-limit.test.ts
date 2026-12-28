import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/rate-limit.js';

describe('RateLimiter', () => {
  it('allows up to maxRequests within window and resets after window expires', () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow('u1', 0)).toBe(true);
    expect(limiter.allow('u1', 100)).toBe(true);
    expect(limiter.allow('u1', 200)).toBe(false);
    expect(limiter.allow('u2', 200)).toBe(true);
    expect(limiter.allow('u1', 1001)).toBe(true);
  });

  it('forgets expired keys instead of growing without bound', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let i = 0; i < 10_000; i += 1) limiter.allow(`ip${i}`, 0);
    limiter.allow('recent', 5000);
    expect(limiter.trackedKeys).toBe(1);
    expect(limiter.allow('recent', 5001)).toBe(false);
  });

  it('caps tracked keys under a burst of live keys by evicting the oldest', () => {
    const limiter = new RateLimiter(1, 60_000, 3);
    expect(limiter.allow('k1', 100)).toBe(true);
    expect(limiter.allow('k2', 200)).toBe(true);
    expect(limiter.allow('k3', 300)).toBe(true);
    expect(limiter.allow('k4', 400)).toBe(true);
    expect(limiter.trackedKeys).toBe(3);
    expect(limiter.allow('k4', 401)).toBe(false);
  });
});
