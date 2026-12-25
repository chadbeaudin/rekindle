import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HighlightStore, type HighlightWithBook } from '../src/db.js';
import {
  formatHtmlEmail,
  formatPlainText,
  formatSms,
  formatTelegramMessages,
  runDigest,
} from '../src/digest.js';
import type { Notifier } from '../src/notifiers/types.js';

const sampleHighlights: HighlightWithBook[] = [
  {
    id: '1',
    bookAsin: 'B1',
    bookTitle: 'Thinking, Fast & Slow',
    bookAuthor: 'Daniel Kahneman',
    text: 'Nothing in life is as important as you think it is <while thinking about it>.',
    note: 'Focusing illusion',
    location: 'Location: 420',
    color: 'yellow',
    createdAt: '2026-01-01T00:00:00Z',
    lastSentAt: null,
    sendCount: 0,
  },
];

describe('digest formatters', () => {
  it('formats plain text and escapes HTML in email and Telegram output', () => {
    expect(formatPlainText(sampleHighlights)).toContain('Thinking, Fast & Slow');
    expect(formatPlainText(sampleHighlights)).toContain('Note: Focusing illusion');

    const html = formatHtmlEmail(sampleHighlights);
    expect(html).toContain('&lt;while thinking about it&gt;');
    expect(html).toContain('Thinking, Fast &amp; Slow');

    const tg = formatTelegramMessages(sampleHighlights);
    expect(tg).toHaveLength(1);
    expect(tg[0]).toContain('<blockquote>Nothing in life is as important as you think it is &lt;while thinking about it&gt;.</blockquote>');
    expect(tg[0]).toContain('<b>Thinking, Fast &amp; Slow</b> — Daniel Kahneman');
  });

  it('splits oversized Telegram digests into multiple chunks under 4096 chars', () => {
    const huge: HighlightWithBook[] = Array.from({ length: 10 }, (_, i) => ({
      ...sampleHighlights[0],
      id: String(i),
      text: 'x'.repeat(800),
    }));
    const chunks = formatTelegramMessages(huge);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4096);
    }
  });

  it('truncates oversized SMS bodies cleanly', () => {
    const huge: HighlightWithBook[] = Array.from({ length: 5 }, (_, i) => ({
      ...sampleHighlights[0],
      id: String(i),
      text: 'y'.repeat(500),
    }));
    const sms = formatSms(huge);
    expect(sms.length).toBeLessThanOrEqual(1500);
    expect(sms.endsWith('…')).toBe(true);
  });
});

describe('runDigest', () => {
  let store: HighlightStore;

  beforeEach(() => {
    store = new HighlightStore(':memory:');
    store.syncBooks([
      {
        asin: 'B1',
        title: 'Book One',
        author: 'Author One',
        highlights: [{ text: 'Quote one' }, { text: 'Quote two' }],
      },
    ]);
  });

  afterEach(() => {
    store.close();
  });

  it('marks highlights as sent when at least one notifier succeeds', async () => {
    const okNotifier: Notifier = { name: 'telegram', send: vi.fn().mockResolvedValue(undefined) };
    const failNotifier: Notifier = {
      name: 'sms',
      send: vi.fn().mockRejectedValue(new Error('Twilio down')),
    };

    const result = await runDigest(store, [okNotifier, failNotifier], 1);
    expect(result.highlightsSent).toBe(1);
    expect(result.results).toEqual([
      { channel: 'telegram', ok: true },
      { channel: 'sms', ok: false, error: 'Twilio down' },
    ]);

    const sentCount = store.listHighlights().filter((h) => h.sendCount === 1).length;
    expect(sentCount).toBe(1);
  });

  it('does not mark highlights as sent if every notifier fails', async () => {
    const failNotifier: Notifier = {
      name: 'email',
      send: vi.fn().mockRejectedValue(new Error('SMTP error')),
    };

    const result = await runDigest(store, [failNotifier], 2);
    expect(result.highlightsSent).toBe(0);
    expect(store.listHighlights().every((h) => h.sendCount === 0)).toBe(true);
  });
});
