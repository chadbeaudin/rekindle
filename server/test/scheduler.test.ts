import { describe, expect, it } from 'vitest';
import { shouldSendScheduledDigest } from '../src/scheduler.js';

describe('shouldSendScheduledDigest', () => {
  const now = new Date('2026-12-27T08:00:00Z');

  it('never sends when paused', () => {
    expect(shouldSendScheduledDigest('paused', null, now)).toBe(false);
    expect(shouldSendScheduledDigest('paused', '2026-01-01T08:00:00Z', now)).toBe(false);
  });

  it('always sends on first run when not paused', () => {
    expect(shouldSendScheduledDigest('daily', null, now)).toBe(true);
    expect(shouldSendScheduledDigest('every_3_days', null, now)).toBe(true);
    expect(shouldSendScheduledDigest('weekly', null, now)).toBe(true);
  });

  it('respects daily, every_3_days, and weekly intervals', () => {
    const oneDayAgo = new Date('2026-12-26T08:00:00Z').toISOString();
    const twoDaysAgo = new Date('2026-12-25T08:00:00Z').toISOString();
    const threeDaysAgo = new Date('2026-12-24T08:00:00Z').toISOString();
    const sixDaysAgo = new Date('2026-12-21T08:00:00Z').toISOString();
    const sevenDaysAgo = new Date('2026-12-20T08:00:00Z').toISOString();

    expect(shouldSendScheduledDigest('daily', oneDayAgo, now)).toBe(true);
    expect(shouldSendScheduledDigest('every_3_days', twoDaysAgo, now)).toBe(false);
    expect(shouldSendScheduledDigest('every_3_days', threeDaysAgo, now)).toBe(true);
    expect(shouldSendScheduledDigest('weekly', sixDaysAgo, now)).toBe(false);
    expect(shouldSendScheduledDigest('weekly', sevenDaysAgo, now)).toBe(true);
  });
});
