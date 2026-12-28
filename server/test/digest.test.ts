import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_USER_ID, HighlightStore, type HighlightWithBook } from '../src/db.js';
import type { AppConfig } from '../src/config.js';
import {
  buildNotifiersForUser,
  formatHtmlEmail,
  formatPlainText,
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
    expect(tg[0]).toContain(
      '<blockquote>Nothing in life is as important as you think it is &lt;while thinking about it&gt;.</blockquote>',
    );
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
});

describe('runDigest', () => {
  let store: HighlightStore;

  beforeEach(() => {
    store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 't' });
    store.syncBooks(ADMIN_USER_ID, [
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

  it('marks highlights as sent when at least one notifier succeeds and sanitizes errors', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const okNotifier: Notifier = { name: 'telegram', send: vi.fn().mockResolvedValue(undefined) };
    const failNotifier: Notifier = {
      name: 'email',
      send: vi.fn().mockRejectedValue(new Error('SMTP internal-host.lan down')),
    };

    const result = await runDigest(store, ADMIN_USER_ID, [okNotifier, failNotifier], 1);
    expect(result.highlightsSent).toBe(1);
    expect(result.results).toEqual([
      { channel: 'telegram', ok: true },
      { channel: 'email', ok: false, error: 'Delivery failed' },
    ]);

    const sentCount = store.listHighlights(ADMIN_USER_ID).filter((h) => h.sendCount === 1).length;
    expect(sentCount).toBe(1);
  });

  it('does not mark highlights as sent if every notifier fails', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const failNotifier: Notifier = {
      name: 'email',
      send: vi.fn().mockRejectedValue(new Error('SMTP error')),
    };

    const result = await runDigest(store, ADMIN_USER_ID, [failNotifier], 2);
    expect(result.highlightsSent).toBe(0);
    expect(store.listHighlights(ADMIN_USER_ID).every((h) => h.sendCount === 0)).toBe(true);
  });
});

describe('buildNotifiersForUser', () => {
  it('delivers email only to a confirmed address', () => {
    const store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 't' });
    const config: AppConfig = {
      port: 0,
      apiToken: 't',
      dbPath: ':memory:',
      digestCron: '0 8 * * *',
      digestCount: 3,
      digestFrequency: 'daily',
      email: { host: 'smtp.test', port: 587, secure: false, user: '', pass: '', from: 'a@b.com' },
    };
    const { id } = store.createUser('alex');
    const unconfirmed = store.updateUserSettings(id, { emailEnabled: true, emailTo: 'alex@example.com' })!;
    expect(buildNotifiersForUser(config, unconfirmed)).toHaveLength(0);

    store.verifyEmailCode(id, store.createEmailCode(id));
    expect(buildNotifiersForUser(config, store.getUserById(id)!).map((n) => n.name)).toEqual(['email']);
    store.close();
  });
});
