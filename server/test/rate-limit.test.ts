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
});
