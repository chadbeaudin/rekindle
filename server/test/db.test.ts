import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN_USER_ID, HighlightStore, StorageLimitError } from '../src/db.js';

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

  it('requires the current, unexpired code to verify an email and resets when the address changes', () => {
    const alex = store.createUser('Alex');
    store.updateUserSettings(alex.id, { emailTo: 'alex@example.com' });
    const now = new Date('2026-01-01T08:00:00Z');
    const code = store.createEmailCode(alex.id, now);
    expect(code).toMatch(/^\d{6}$/);

    expect(store.verifyEmailCode(alex.id, code, new Date('2026-01-01T08:31:00Z'))).toBe(false);
    expect(store.verifyEmailCode(alex.id, code, now)).toBe(true);
    expect(store.verifyEmailCode(alex.id, code, now)).toBe(false);
    expect(store.getUserById(alex.id)?.emailVerified).toBe(true);

    expect(store.updateUserSettings(alex.id, { digestCount: 5 })?.emailVerified).toBe(true);
    expect(store.updateUserSettings(alex.id, { emailTo: 'new@example.com' })?.emailVerified).toBe(false);
  });

  it('does not let a code sent to one address verify another', () => {
    const alex = store.createUser('Alex');
    store.updateUserSettings(alex.id, { emailTo: 'mine@example.com' });
    const code = store.createEmailCode(alex.id);
    store.updateUserSettings(alex.id, { emailTo: 'victim@example.com' });
    expect(store.verifyEmailCode(alex.id, code)).toBe(false);
  });

  it('locks an email code after five wrong attempts', () => {
    const alex = store.createUser('Alex');
    store.updateUserSettings(alex.id, { emailTo: 'alex@example.com' });
    const code = store.createEmailCode(alex.id);
    for (let i = 0; i < 5; i += 1) expect(store.verifyEmailCode(alex.id, 'wrong')).toBe(false);
    expect(store.verifyEmailCode(alex.id, code)).toBe(false);
  });

  it('rolls back a sync that exceeds any storage limit', () => {
    const limited = new HighlightStore(':memory:', { maxBooks: 1, maxHighlights: 2, maxCharacters: 10 });
    limited.ensureAdminUser({ token: 'admin-token' });
    const book = (asin: string, ...texts: string[]) => ({
      asin,
      title: 'T',
      author: 'A',
      highlights: texts.map((text) => ({ text })),
    });

    limited.syncBooks(ADMIN_USER_ID, [book('B1', 'one')]);
    for (const books of [[book('B2')], [book('B1', 'a', 'b')], [book('B1', 'way too long')]]) {
      expect(() => limited.syncBooks(ADMIN_USER_ID, books)).toThrow(StorageLimitError);
    }
    expect(limited.getStats(ADMIN_USER_ID)).toMatchObject({ totalBooks: 1, totalHighlights: 1 });
    limited.close();
  });

  it('upgrades plaintext passwords to hashes, keeping logins, data, and existing email delivery', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rekindle-hash-'));
    const dbPath = join(dir, 'v2.db');
    const plaintext = 'c0ffee'.repeat(8);
    try {
      const old = new DatabaseSync(dbPath);
      old.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE users (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
          is_admin INTEGER NOT NULL DEFAULT 0, digest_count INTEGER NOT NULL DEFAULT 3,
          digest_frequency TEXT NOT NULL DEFAULT 'daily', last_digest_at TEXT, last_sync_at TEXT,
          email_enabled INTEGER NOT NULL DEFAULT 0, email_to TEXT, telegram_enabled INTEGER NOT NULL DEFAULT 0,
          telegram_chat_id TEXT, telegram_link_code TEXT UNIQUE, created_at TEXT NOT NULL
        );
        CREATE TABLE books (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, asin TEXT NOT NULL, title TEXT NOT NULL,
          author TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, asin)
        );
        INSERT INTO users (id, username, name, token, email_enabled, email_to, created_at)
        VALUES ('usr_1', 'chad', 'chad', '${plaintext}', 1, 'chad@example.com', '2026-01-01T00:00:00Z');
        INSERT INTO books VALUES ('usr_1', 'B001', 'Dune', 'Frank Herbert', '2026-01-01T00:00:00Z');
      `);
      old.close();

      const upgraded = new HighlightStore(dbPath);
      expect(upgraded.getUserByToken(plaintext)).toMatchObject({ id: 'usr_1', emailVerified: true });
      expect(upgraded.getStats('usr_1').totalBooks).toBe(1);
      for (const file of readdirSync(dir)) {
        expect(readFileSync(join(dir, file)).includes(plaintext)).toBe(false);
      }
      upgraded.close();

      const reopened = new HighlightStore(dbPath);
      expect(reopened.getUserByToken(plaintext)?.id).toBe('usr_1');
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('expires Telegram link codes after 30 minutes and regenerates expired codes', () => {
    const alex = store.createUser('Alex');
    const t0 = new Date('2026-01-01T08:00:00Z');
    const code1 = store.getOrCreateTelegramLinkCode(alex.id, t0);
    expect(store.getOrCreateTelegramLinkCode(alex.id, new Date('2026-01-01T08:15:00Z'))).toBe(code1);

    const afterExpiry = new Date('2026-01-01T08:31:00Z');
    expect(store.linkTelegramByCode(code1, '12345', afterExpiry)).toBeNull();

    const code2 = store.getOrCreateTelegramLinkCode(alex.id, afterExpiry);
    expect(code2).not.toBe(code1);
    expect(store.linkTelegramByCode(code2, '12345', afterExpiry)?.telegramChatId).toBe('12345');
  });
});
