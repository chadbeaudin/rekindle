import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN_USER_ID, HighlightStore } from '../src/db.js';

describe('HighlightStore', () => {
  let store: HighlightStore;

  beforeEach(() => {
    store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 'admin-token' });
  });

  afterEach(() => {
    store.close();
  });

  it('syncs books and deduplicates repeated highlights while preserving send counts', () => {
    const first = store.syncBooks(ADMIN_USER_ID, [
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

    const picked = store.pickDigestHighlights(ADMIN_USER_ID, 1);
    store.markHighlightsSent([picked[0].id], '2026-01-01T08:00:00.000Z');

    const second = store.syncBooks(ADMIN_USER_ID, [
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

    const all = store.listHighlights(ADMIN_USER_ID);
    const updated = all.find((h) => h.location === 'Location: 100');
    expect(updated?.note).toBe('Added note');
    const previouslySent = all.find((h) => h.id === picked[0].id);
    expect(previouslySent?.sendCount).toBe(1);
  });

  it('isolates books, highlights, and settings per user', () => {
    const alex = store.createUser('Alex');

    store.syncBooks(ADMIN_USER_ID, [
      {
        asin: 'B001',
        title: 'Dune',
        author: 'Frank Herbert',
        highlights: [{ text: 'Fear is the mind-killer.' }],
      },
    ]);

    store.syncBooks(alex.id, [
      {
        asin: 'B001',
        title: 'Dune',
        author: 'Frank Herbert',
        highlights: [{ text: 'Fear is the mind-killer.' }, { text: 'The spice must flow.' }],
      },
    ]);

    expect(store.getStats(ADMIN_USER_ID).totalHighlights).toBe(1);
    expect(store.getStats(alex.id).totalHighlights).toBe(2);
    expect(store.getUserByToken(alex.token)?.id).toBe(alex.id);
    expect(store.deleteUser(ADMIN_USER_ID)).toBe(false);
    expect(store.deleteUser(alex.id)).toBe(true);
    expect(store.getUserByToken(alex.token)).toBeNull();
  });

  it('links Telegram chat id by code and updates user settings', () => {
    const alex = store.createUser('Alex');
    const code = store.getOrCreateTelegramLinkCode(alex.id);
    const linked = store.linkTelegramByCode(code, '987654321');

    expect(linked?.telegramChatId).toBe('987654321');
    expect(linked?.telegramEnabled).toBe(true);
    expect(linked?.telegramLinkCode).toBeNull();

    const updated = store.updateUserSettings(alex.id, {
      digestCount: 5,
      digestFrequency: 'every_3_days',
      emailEnabled: true,
      emailTo: 'alex@example.com',
    });
    expect(updated?.digestCount).toBe(5);
    expect(updated?.digestFrequency).toBe('every_3_days');
    expect(updated?.emailEnabled).toBe(true);
    expect(updated?.emailTo).toBe('alex@example.com');
  });

  it('migrates a legacy single-user v1 database to multi-user without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rekindle-migrate-'));
    const dbPath = join(dir, 'v1.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE books (asin TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE highlights (
          id TEXT PRIMARY KEY, book_asin TEXT NOT NULL, text TEXT NOT NULL, note TEXT,
          location TEXT, color TEXT, created_at TEXT NOT NULL, last_sent_at TEXT, send_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO books VALUES ('B001', 'Lonesome Dove', 'Larry McMurtry', '2026-01-01T00:00:00Z');
        INSERT INTO highlights VALUES ('oldhash', 'B001', 'A good quote.', NULL, 'Loc 1', 'yellow', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 2);
        INSERT INTO sync_meta VALUES ('digest_count', '4'), ('digest_frequency', 'weekly');
      `);
      legacy.close();

      const upgraded = new HighlightStore(dbPath);
      const admin = upgraded.ensureAdminUser({ token: 'my-secret' });
      expect(admin.username).toBe('admin');
      expect(admin.digestCount).toBe(4);
      expect(admin.digestFrequency).toBe('paused');
      expect(upgraded.getStats(ADMIN_USER_ID).totalHighlights).toBe(1);
      expect(upgraded.listHighlights(ADMIN_USER_ID)[0].sendCount).toBe(2);

      // Re-syncing the same highlight deduplicates cleanly
      const resync = upgraded.syncBooks(ADMIN_USER_ID, [
        {
          asin: 'B001',
          title: 'Lonesome Dove',
          author: 'Larry McMurtry',
          highlights: [{ text: 'A good quote.', location: 'Loc 1' }],
        },
      ]);
      expect(resync.highlightsAdded).toBe(0);
      expect(resync.totalHighlights).toBe(1);
      upgraded.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
