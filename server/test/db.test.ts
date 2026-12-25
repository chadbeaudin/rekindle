import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HighlightStore } from '../src/db.js';

describe('HighlightStore', () => {
  let store: HighlightStore;

  beforeEach(() => {
    store = new HighlightStore(':memory:');
  });

  afterEach(() => {
    store.close();
  });

  it('syncs books and deduplicates repeated highlights while preserving send counts', () => {
    const first = store.syncBooks([
      {
        asin: 'B001',
        title: 'Clean Code',
        author: 'Robert C. Martin',
        highlights: [
          { text: 'Functions should do one thing.', location: 'Location: 100', color: 'yellow' },
          { text: 'Leave the campground cleaner.', location: 'Location: 200', note: 'Boy Scout Rule' },
        ],
      },
    ]);

    expect(first.booksSynced).toBe(1);
    expect(first.highlightsAdded).toBe(2);
    expect(first.totalHighlights).toBe(2);

    const picked = store.pickDigestHighlights(1);
    store.markHighlightsSent([picked[0].id], '2026-01-01T08:00:00.000Z');

    const second = store.syncBooks([
      {
        asin: 'B001',
        title: 'Clean Code',
        author: 'Robert C. Martin',
        highlights: [
          { text: 'Functions should do one thing.', location: 'Location: 100', note: 'Added note' },
          { text: 'Leave the campground cleaner.', location: 'Location: 200', note: 'Boy Scout Rule' },
          { text: 'Meaningful names matter.', location: 'Location: 300' },
        ],
      },
    ]);

    expect(second.highlightsAdded).toBe(1);
    expect(second.totalHighlights).toBe(3);

    const all = store.listHighlights();
    const updated = all.find((h) => h.location === 'Location: 100');
    expect(updated?.note).toBe('Added note');
    const previouslySent = all.find((h) => h.id === picked[0].id);
    expect(previouslySent?.sendCount).toBe(1);
  });

  it('prioritizes unsent and least-recently-sent highlights for digests', () => {
    store.syncBooks([
      {
        asin: 'B002',
        title: 'Deep Work',
        author: 'Cal Newport',
        highlights: [
          { text: 'Highlight A', location: '1' },
          { text: 'Highlight B', location: '2' },
          { text: 'Highlight C', location: '3' },
        ],
      },
    ]);

    const batch1 = store.pickDigestHighlights(2);
    expect(batch1).toHaveLength(2);
    store.markHighlightsSent(
      batch1.map((h) => h.id),
      '2026-01-01T08:00:00.000Z',
    );

    const batch2 = store.pickDigestHighlights(1);
    expect(batch2).toHaveLength(1);
    expect(batch1.map((h) => h.id)).not.toContain(batch2[0].id);
  });

  it('filters highlights by query and book asin', () => {
    store.syncBooks([
      {
        asin: 'B010',
        title: 'Dune',
        author: 'Frank Herbert',
        highlights: [{ text: 'Fear is the mind-killer.' }],
      },
      {
        asin: 'B020',
        title: 'The Pragmatic Programmer',
        author: 'Andy Hunt',
        highlights: [{ text: 'Care about your craft.' }],
      },
    ]);

    expect(store.listHighlights({ q: 'mind-killer' })).toHaveLength(1);
    expect(store.listHighlights({ bookAsin: 'B020' })[0].bookTitle).toBe('The Pragmatic Programmer');
    expect(store.listBooks()).toHaveLength(2);
    expect(store.getStats().totalHighlights).toBe(2);
  });

  it('persists and clamps digestCount setting with fallback', () => {
    expect(store.getDigestCount(3)).toBe(3);
    expect(store.setDigestCount(7)).toBe(7);
    expect(store.getDigestCount(3)).toBe(7);
    expect(store.setDigestCount(999)).toBe(50);
    expect(store.getDigestCount(3)).toBe(50);
  });
});
