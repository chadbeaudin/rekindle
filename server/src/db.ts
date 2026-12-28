import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DigestFrequency = 'daily' | 'every_3_days' | 'weekly' | 'paused';

export const VALID_DIGEST_FREQUENCIES: readonly DigestFrequency[] = [
  'daily',
  'every_3_days',
  'weekly',
  'paused',
];

export function isDigestFrequency(value: unknown): value is DigestFrequency {
  return typeof value === 'string' && (VALID_DIGEST_FREQUENCIES as readonly string[]).includes(value);
}

export interface UserRecord {
  id: string;
  username: string;
  name: string;
  isAdmin: boolean;
  digestCount: number;
  digestFrequency: DigestFrequency;
  lastDigestAt: string | null;
  lastSyncAt: string | null;
  emailEnabled: boolean;
  emailTo: string | null;
  emailVerified: boolean;
  telegramEnabled: boolean;
  telegramChatId: string | null;
  telegramLinkCode: string | null;
  createdAt: string;
}

export type CreatedUser = UserRecord & { token: string };

export interface UserSummary {
  id: string;
  username: string;
  name: string;
  isAdmin: boolean;
  totalBooks: number;
  totalHighlights: number;
  digestCount: number;
  digestFrequency: DigestFrequency;
  emailEnabled: boolean;
  emailTo: string | null;
  emailVerified: boolean;
  telegramEnabled: boolean;
  telegramConnected: boolean;
  lastSyncAt: string | null;
  createdAt: string;
}

export interface UserSettingsPatch {
  digestCount?: number;
  digestFrequency?: DigestFrequency;
  emailEnabled?: boolean;
  emailTo?: string | null;
  telegramEnabled?: boolean;
  telegramChatId?: string | null;
}

export interface SyncHighlightInput {
  text: string;
  note?: string | null;
  location?: string | null;
  color?: string | null;
}

export interface SyncBookInput {
  asin: string;
  title: string;
  author: string;
  highlights: SyncHighlightInput[];
}

export interface SyncResult {
  booksSynced: number;
  highlightsAdded: number;
  totalBooks: number;
  totalHighlights: number;
  syncedAt: string;
}

export interface HighlightWithBook {
  id: string;
  bookAsin: string;
  bookTitle: string;
  bookAuthor: string;
  text: string;
  note: string | null;
  location: string | null;
  color: string | null;
  createdAt: string;
  lastSentAt: string | null;
  sendCount: number;
}

export interface BookSummary {
  asin: string;
  title: string;
  author: string;
  highlightCount: number;
  updatedAt: string;
}

export interface Stats {
  totalBooks: number;
  totalHighlights: number;
  lastSyncAt: string | null;
}

export interface AdminSeedOptions {
  token: string;
  defaultDigestCount?: number;
  defaultDigestFrequency?: DigestFrequency;
  defaultEmailTo?: string;
  defaultTelegramChatId?: string;
}

export interface StorageLimits {
  maxBooks: number;
  maxHighlights: number;
  maxCharacters: number;
}

export class StorageLimitError extends Error {
  constructor() {
    super('Storage limit reached for this account');
  }
}

export const DEFAULT_STORAGE_LIMITS: StorageLimits = {
  maxBooks: 5_000,
  maxHighlights: 50_000,
  maxCharacters: 25_000_000,
};

export const ADMIN_USER_ID = 'admin';
const EMAIL_CODE_TTL_MS = 30 * 60 * 1000;
const TELEGRAM_CODE_TTL_MS = 30 * 60 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const USERNAME_RE = /^[a-z0-9_-]{2,32}$/;

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

export function highlightId(
  userId: string,
  bookAsin: string,
  text: string,
  location?: string | null,
): string {
  return createHash('sha256')
    .update(`${userId}|${bookAsin}|${text.trim()}|${(location ?? '').trim()}`)
    .digest('hex')
    .slice(0, 24);
}

// Unsalted SHA-256 is sufficient because Access Passwords are long random strings, not user-chosen.
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return randomBytes(24).toString('hex');
}

export class HighlightStore {
  private readonly db: DatabaseSync;

  constructor(
    dbPath: string,
    private readonly limits: StorageLimits = DEFAULT_STORAGE_LIMITS,
  ) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private tableExists(name: string): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) as { name: string } | undefined;
    return Boolean(row);
  }

  private hasColumn(table: string, column: string): boolean {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return cols.some((c) => c.name === column);
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        is_admin INTEGER NOT NULL DEFAULT 0,
        digest_count INTEGER NOT NULL DEFAULT 3,
        digest_frequency TEXT NOT NULL DEFAULT 'daily',
        last_digest_at TEXT,
        last_sync_at TEXT,
        email_enabled INTEGER NOT NULL DEFAULT 0,
        email_to TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        email_code TEXT,
        email_code_expires_at TEXT,
        email_code_attempts INTEGER NOT NULL DEFAULT 0,
        telegram_enabled INTEGER NOT NULL DEFAULT 0,
        telegram_chat_id TEXT,
        telegram_link_code TEXT UNIQUE,
        telegram_link_code_expires_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    if (!this.hasColumn('users', 'username')) {
      this.db.exec('ALTER TABLE users ADD COLUMN username TEXT');
      this.db.exec("UPDATE users SET username = LOWER(id) WHERE username IS NULL");
      this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username)');
    }

    if (!this.hasColumn('users', 'email_verified')) this.addEmailVerificationColumns();
    if (!this.hasColumn('users', 'telegram_link_code_expires_at')) {
      this.db.exec('ALTER TABLE users ADD COLUMN telegram_link_code_expires_at TEXT');
    }
    if (this.hasColumn('users', 'token')) this.hashStoredTokens();

    const needsV1Migration = this.tableExists('books') && !this.hasColumn('books', 'user_id');

    if (needsV1Migration) {
      this.migrateFromSingleUser();
      return;
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS books (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        asin TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, asin)
      );

      CREATE TABLE IF NOT EXISTS highlights (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        book_asin TEXT NOT NULL,
        text TEXT NOT NULL,
        note TEXT,
        location TEXT,
        color TEXT,
        created_at TEXT NOT NULL,
        last_sent_at TEXT,
        send_count INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id, book_asin) REFERENCES books(user_id, asin) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_highlights_user_book ON highlights(user_id, book_asin);
      CREATE INDEX IF NOT EXISTS idx_highlights_user_digest ON highlights(user_id, send_count, last_sent_at);
    `);
  }

  private addEmailVerificationColumns(): void {
    this.db.exec(`
      BEGIN;
      ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN email_code TEXT;
      ALTER TABLE users ADD COLUMN email_code_expires_at TEXT;
      ALTER TABLE users ADD COLUMN email_code_attempts INTEGER NOT NULL DEFAULT 0;
      UPDATE users SET email_verified = 1 WHERE email_to IS NOT NULL;
      COMMIT;
    `);
  }

  private hashStoredTokens(): void {
    this.db.exec('BEGIN');
    try {
      const rows = this.db.prepare('SELECT id, token FROM users').all() as Array<{ id: string; token: string }>;
      this.db.exec('ALTER TABLE users RENAME COLUMN token TO token_hash');
      const update = this.db.prepare('UPDATE users SET token_hash = ? WHERE id = ?');
      for (const { id, token } of rows) update.run(hashToken(token), id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    // Rewrites the file so the old plaintext does not linger in free pages or the WAL.
    this.db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  private migrateFromSingleUser(): void {
    const now = new Date().toISOString();
    const getMeta = (key: string): string | null => {
      const row = this.db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(key) as
        | { value: string }
        | undefined;
      return row?.value ?? null;
    };

    const digestCount = Number(getMeta('digest_count')) || 3;
    const rawFreq = getMeta('digest_frequency');
    const digestFrequency: DigestFrequency = isDigestFrequency(rawFreq) ? rawFreq : 'daily';
    const lastDigestAt = getMeta('last_digest_at');
    const lastSyncAt = getMeta('last_sync_at');

    this.db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    try {
      this.db
        .prepare(`
          INSERT OR IGNORE INTO users (
            id, username, name, token_hash, is_admin, digest_count, digest_frequency,
            last_digest_at, last_sync_at, created_at
          ) VALUES (?, 'admin', 'Admin', ?, 1, ?, 'paused', ?, ?, ?)
        `)
        .run(
          ADMIN_USER_ID,
          hashToken(generateToken()),
          digestCount,
          lastDigestAt,
          lastSyncAt,
          now,
        );

      this.db.exec(`
        ALTER TABLE books RENAME TO books_v1;
        ALTER TABLE highlights RENAME TO highlights_v1;

        CREATE TABLE books (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          asin TEXT NOT NULL,
          title TEXT NOT NULL,
          author TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, asin)
        );

        CREATE TABLE highlights (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          book_asin TEXT NOT NULL,
          text TEXT NOT NULL,
          note TEXT,
          location TEXT,
          color TEXT,
          created_at TEXT NOT NULL,
          last_sent_at TEXT,
          send_count INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (user_id, book_asin) REFERENCES books(user_id, asin) ON DELETE CASCADE
        );

        INSERT INTO books (user_id, asin, title, author, updated_at)
        SELECT '${ADMIN_USER_ID}', asin, title, author, updated_at FROM books_v1;
      `);

      const oldHighlights = this.db
        .prepare(
          'SELECT book_asin, text, note, location, color, created_at, last_sent_at, send_count FROM highlights_v1',
        )
        .all() as Array<Record<string, unknown>>;

      const insertNew = this.db.prepare(`
        INSERT OR IGNORE INTO highlights (
          id, user_id, book_asin, text, note, location, color, created_at, last_sent_at, send_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const h of oldHighlights) {
        const asin = String(h.book_asin);
        const text = String(h.text);
        const location = h.location === null ? null : String(h.location);
        const newId = highlightId(ADMIN_USER_ID, asin, text, location);
        insertNew.run(
          newId,
          ADMIN_USER_ID,
          asin,
          text,
          h.note === null ? null : String(h.note),
          location,
          h.color === null ? null : String(h.color),
          String(h.created_at),
          h.last_sent_at === null ? null : String(h.last_sent_at),
          Number(h.send_count),
        );
      }

      this.db.exec(`
        DROP TABLE highlights_v1;
        DROP TABLE books_v1;
        CREATE INDEX IF NOT EXISTS idx_highlights_user_book ON highlights(user_id, book_asin);
        CREATE INDEX IF NOT EXISTS idx_highlights_user_digest ON highlights(user_id, send_count, last_sent_at);
        COMMIT;
      `);
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  ensureAdminUser(opts: AdminSeedOptions): UserRecord {
    const existing = this.getUserById(ADMIN_USER_ID);
    const now = new Date().toISOString();
    const tokenHash = hashToken(opts.token);

    if (!existing) {
      this.db
        .prepare(`
          INSERT INTO users (
            id, username, name, token_hash, is_admin, digest_count, digest_frequency, created_at
          ) VALUES (?, 'admin', 'Admin', ?, 1, ?, 'paused', ?)
        `)
        .run(ADMIN_USER_ID, tokenHash, opts.defaultDigestCount ?? 3, now);
    } else {
      this.db.prepare('UPDATE users SET token_hash = ? WHERE id = ?').run(tokenHash, ADMIN_USER_ID);
    }

    return this.getUserById(ADMIN_USER_ID)!;
  }

  createUser(usernameInput: string, nameInput?: string): CreatedUser {
    const username = normalizeUsername(usernameInput);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 2-32 lowercase letters, numbers, hyphens, or underscores');
    }
    const existing = this.db
      .prepare('SELECT 1 FROM users WHERE username = ?')
      .get(username);
    if (existing) {
      throw new Error(`Username "${username}" is already taken`);
    }

    const id = `usr_${randomBytes(6).toString('hex')}`;
    const token = generateToken();
    const name = nameInput?.trim() || username;
    const now = new Date().toISOString();

    this.db
      .prepare(`
        INSERT INTO users (id, username, name, token_hash, is_admin, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
      `)
      .run(id, username, name, hashToken(token), now);

    return { ...this.getUserById(id)!, token };
  }

  resetUserToken(userId: string): string | null {
    if (userId === ADMIN_USER_ID) return null;
    const token = generateToken();
    const res = this.db.prepare('UPDATE users SET token_hash = ? WHERE id = ?').run(hashToken(token), userId);
    return Number(res.changes) > 0 ? token : null;
  }

  deleteUser(userId: string): boolean {
    if (userId === ADMIN_USER_ID) return false;
    const res = this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return Number(res.changes) > 0;
  }

  getUserById(userId: string): UserRecord | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    return row ? mapUserRow(row) : null;
  }

  getUserByToken(token: string): UserRecord | null {
    const row = this.db.prepare('SELECT * FROM users WHERE token_hash = ?').get(hashToken(token)) as
      | Record<string, unknown>
      | undefined;
    return row ? mapUserRow(row) : null;
  }

  listAllUsers(): UserRecord[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY is_admin DESC, created_at ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map(mapUserRow);
  }

  listUserSummaries(): UserSummary[] {
    const rows = this.db
      .prepare(`
        SELECT
          u.*,
          (SELECT COUNT(*) FROM books b WHERE b.user_id = u.id) AS total_books,
          (SELECT COUNT(*) FROM highlights h WHERE h.user_id = u.id) AS total_highlights
        FROM users u
        WHERE u.is_admin = 0
        ORDER BY u.created_at ASC
      `)
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => {
      const u = mapUserRow(row);
      return {
        id: u.id,
        username: u.username,
        name: u.name,
        isAdmin: u.isAdmin,
        totalBooks: Number(row.total_books),
        totalHighlights: Number(row.total_highlights),
        digestCount: u.digestCount,
        digestFrequency: u.digestFrequency,
        emailEnabled: u.emailEnabled,
        emailTo: u.emailTo,
        emailVerified: u.emailVerified,
        telegramEnabled: u.telegramEnabled,
        telegramConnected: Boolean(u.telegramChatId),
        lastSyncAt: u.lastSyncAt,
        createdAt: u.createdAt,
      };
    });
  }

  updateUserSettings(userId: string, patch: UserSettingsPatch): UserRecord | null {
    const current = this.getUserById(userId);
    if (!current) return null;

    const digestCount =
      patch.digestCount !== undefined
        ? Math.min(50, Math.max(1, Math.round(patch.digestCount)))
        : current.digestCount;
    const digestFrequency = patch.digestFrequency ?? current.digestFrequency;
    const emailEnabled = patch.emailEnabled !== undefined ? patch.emailEnabled : current.emailEnabled;
    const emailTo =
      patch.emailTo !== undefined ? (patch.emailTo?.trim() || null) : current.emailTo;
    const telegramEnabled =
      patch.telegramEnabled !== undefined ? patch.telegramEnabled : current.telegramEnabled;
    const telegramChatId =
      patch.telegramChatId !== undefined
        ? (patch.telegramChatId?.trim() || null)
        : current.telegramChatId;

    this.db
      .prepare(`
        UPDATE users
        SET digest_count = ?, digest_frequency = ?,
            email_enabled = ?, email_to = ?,
            telegram_enabled = ?, telegram_chat_id = ?
        WHERE id = ?
      `)
      .run(
        digestCount,
        digestFrequency,
        emailEnabled ? 1 : 0,
        emailTo,
        telegramEnabled ? 1 : 0,
        telegramChatId,
        userId,
      );

    if (emailTo !== current.emailTo) {
      this.db
        .prepare('UPDATE users SET email_verified = 0, email_code = NULL WHERE id = ?')
        .run(userId);
    }

    return this.getUserById(userId);
  }

  createEmailCode(userId: string, now: Date = new Date()): string {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_MS).toISOString();
    this.db
      .prepare('UPDATE users SET email_code = ?, email_code_expires_at = ?, email_code_attempts = 0 WHERE id = ?')
      .run(code, expiresAt, userId);
    return code;
  }

  verifyEmailCode(userId: string, code: string, now: Date = new Date()): boolean {
    const attempt = this.db
      .prepare(`
        UPDATE users SET email_code_attempts = email_code_attempts + 1
        WHERE id = ? AND email_code IS NOT NULL AND email_code_expires_at > ? AND email_code_attempts < ?
      `)
      .run(userId, now.toISOString(), EMAIL_CODE_MAX_ATTEMPTS);
    if (Number(attempt.changes) === 0) return false;

    const verified = this.db
      .prepare('UPDATE users SET email_verified = 1, email_code = NULL WHERE id = ? AND email_code = ?')
      .run(userId, code);
    return Number(verified.changes) > 0;
  }

  getOrCreateTelegramLinkCode(userId: string, now: Date = new Date()): string {
    const row = this.db
      .prepare('SELECT telegram_link_code, telegram_link_code_expires_at FROM users WHERE id = ?')
      .get(userId) as
      | { telegram_link_code: string | null; telegram_link_code_expires_at: string | null }
      | undefined;
    if (!row) throw new Error('User not found');

    const nowIso = now.toISOString();
    if (row.telegram_link_code && row.telegram_link_code_expires_at && row.telegram_link_code_expires_at > nowIso) {
      return row.telegram_link_code;
    }

    const code = randomBytes(6).toString('hex');
    const expiresAt = new Date(now.getTime() + TELEGRAM_CODE_TTL_MS).toISOString();
    this.db
      .prepare('UPDATE users SET telegram_link_code = ?, telegram_link_code_expires_at = ? WHERE id = ?')
      .run(code, expiresAt, userId);
    return code;
  }

  linkTelegramByCode(code: string, chatId: string, now: Date = new Date()): UserRecord | null {
    const row = this.db
      .prepare('SELECT id FROM users WHERE telegram_link_code = ? AND telegram_link_code_expires_at > ?')
      .get(code.trim(), now.toISOString()) as { id: string } | undefined;
    if (!row) return null;

    const userId = String(row.id);
    this.db
      .prepare(`
        UPDATE users
        SET telegram_chat_id = ?, telegram_enabled = 1,
            telegram_link_code = NULL, telegram_link_code_expires_at = NULL
        WHERE id = ?
      `)
      .run(chatId.trim(), userId);

    return this.getUserById(userId);
  }

  setLastDigestAt(userId: string, sentAt: string = new Date().toISOString()): void {
    this.db.prepare('UPDATE users SET last_digest_at = ? WHERE id = ?').run(sentAt, userId);
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(`
        INSERT INTO sync_meta (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `)
      .run(key, value);
  }

  syncBooks(userId: string, books: SyncBookInput[]): SyncResult {
    // Reject obviously oversized payloads before opening a transaction.
    if (books.length > this.limits.maxBooks) {
      throw new StorageLimitError();
    }
    let incomingHighlights = 0;
    let incomingCharacters = 0;
    for (const book of books) {
      incomingHighlights += book.highlights.length;
      if (incomingHighlights > this.limits.maxHighlights) {
        throw new StorageLimitError();
      }
      for (const h of book.highlights) {
        incomingCharacters += h.text.length + (h.note?.length ?? 0);
        if (incomingCharacters > this.limits.maxCharacters) {
          throw new StorageLimitError();
        }
      }
    }

    const now = new Date().toISOString();
    const upsertBook = this.db.prepare(`
      INSERT INTO books (user_id, asin, title, author, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, asin) DO UPDATE SET
        title = excluded.title,
        author = excluded.author,
        updated_at = excluded.updated_at
    `);

    const insertHighlight = this.db.prepare(`
      INSERT INTO highlights (id, user_id, book_asin, text, note, location, color, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        note = COALESCE(excluded.note, highlights.note),
        color = COALESCE(excluded.color, highlights.color)
    `);

    const existsStmt = this.db.prepare('SELECT 1 FROM highlights WHERE id = ?');
    const updateUserSync = this.db.prepare('UPDATE users SET last_sync_at = ? WHERE id = ?');

    let highlightsAdded = 0;

    this.db.exec('BEGIN');
    try {
      for (const book of books) {
        const asin = book.asin.trim();
        if (!asin) continue;
        upsertBook.run(
          userId,
          asin,
          book.title.trim() || 'Untitled',
          book.author.trim() || 'Unknown',
          now,
        );

        for (const h of book.highlights) {
          const text = h.text.trim();
          if (!text) continue;
          const id = highlightId(userId, asin, text, h.location);
          const alreadyExists = existsStmt.get(id) !== undefined;
          insertHighlight.run(
            id,
            userId,
            asin,
            text,
            h.note?.trim() || null,
            h.location?.trim() || null,
            h.color?.trim() || null,
            now,
          );
          if (!alreadyExists) {
            highlightsAdded += 1;
          }
        }
      }
      this.assertWithinStorageLimits(userId);
      updateUserSync.run(now, userId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const stats = this.getStats(userId);
    return {
      booksSynced: books.length,
      highlightsAdded,
      totalBooks: stats.totalBooks,
      totalHighlights: stats.totalHighlights,
      syncedAt: now,
    };
  }

  private assertWithinStorageLimits(userId: string): void {
    const { totalBooks, totalHighlights } = this.getStats(userId);
    const { characters } = this.db
      .prepare(`
        SELECT COALESCE(SUM(LENGTH(text) + LENGTH(COALESCE(note, ''))), 0) AS characters
        FROM highlights WHERE user_id = ?
      `)
      .get(userId) as { characters: number };
    if (
      totalBooks > this.limits.maxBooks ||
      totalHighlights > this.limits.maxHighlights ||
      characters > this.limits.maxCharacters
    ) {
      throw new StorageLimitError();
    }
  }

  listHighlights(
    userId: string,
    opts: { q?: string; bookAsin?: string; limit?: number } = {},
  ): HighlightWithBook[] {
    const conditions: string[] = ['h.user_id = ?'];
    const params: (string | number)[] = [userId];

    if (opts.bookAsin) {
      conditions.push('h.book_asin = ?');
      params.push(opts.bookAsin);
    }

    if (opts.q?.trim()) {
      const pattern = `%${opts.q.trim()}%`;
      conditions.push('(h.text LIKE ? OR h.note LIKE ? OR b.title LIKE ? OR b.author LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }

    const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
    params.push(limit);

    const rows = this.db
      .prepare(`
        SELECT
          h.id, h.book_asin, b.title AS book_title, b.author AS book_author,
          h.text, h.note, h.location, h.color, h.created_at, h.last_sent_at, h.send_count
        FROM highlights h
        JOIN books b ON b.user_id = h.user_id AND b.asin = h.book_asin
        WHERE ${conditions.join(' AND ')}
        ORDER BY h.created_at DESC, b.title ASC
        LIMIT ?
      `)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapHighlightRow);
  }

  listBooks(userId: string): BookSummary[] {
    const rows = this.db
      .prepare(`
        SELECT b.asin, b.title, b.author, b.updated_at, COUNT(h.id) AS highlight_count
        FROM books b
        LEFT JOIN highlights h ON h.user_id = b.user_id AND h.book_asin = b.asin
        WHERE b.user_id = ?
        GROUP BY b.asin
        ORDER BY b.title ASC
      `)
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      asin: String(row.asin),
      title: String(row.title),
      author: String(row.author),
      highlightCount: Number(row.highlight_count),
      updatedAt: String(row.updated_at),
    }));
  }

  pickDigestHighlights(userId: string, count: number): HighlightWithBook[] {
    const rows = this.db
      .prepare(`
        SELECT
          h.id, h.book_asin, b.title AS book_title, b.author AS book_author,
          h.text, h.note, h.location, h.color, h.created_at, h.last_sent_at, h.send_count
        FROM highlights h
        JOIN books b ON b.user_id = h.user_id AND b.asin = h.book_asin
        WHERE h.user_id = ?
        ORDER BY h.send_count ASC, h.last_sent_at IS NOT NULL ASC, h.last_sent_at ASC, RANDOM()
        LIMIT ?
      `)
      .all(userId, Math.max(1, count)) as Array<Record<string, unknown>>;

    return rows.map(mapHighlightRow);
  }

  markHighlightsSent(ids: string[], sentAt: string = new Date().toISOString()): void {
    if (ids.length === 0) return;
    const stmt = this.db.prepare(`
      UPDATE highlights
      SET send_count = send_count + 1, last_sent_at = ?
      WHERE id = ?
    `);
    this.db.exec('BEGIN');
    try {
      for (const id of ids) {
        stmt.run(sentAt, id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getStats(userId: string): Stats {
    const bookRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM books WHERE user_id = ?')
      .get(userId) as { count: number };
    const hlRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM highlights WHERE user_id = ?')
      .get(userId) as { count: number };
    const userRow = this.db
      .prepare('SELECT last_sync_at FROM users WHERE id = ?')
      .get(userId) as { last_sync_at: string | null } | undefined;

    return {
      totalBooks: Number(bookRow.count),
      totalHighlights: Number(hlRow.count),
      lastSyncAt: userRow?.last_sync_at ?? null,
    };
  }

  close(): void {
    this.db.close();
  }
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  const rawFreq = String(row.digest_frequency ?? 'daily');
  return {
    id: String(row.id),
    username: String(row.username ?? row.id),
    name: String(row.name),
    isAdmin: Number(row.is_admin) === 1,
    digestCount: Number(row.digest_count),
    digestFrequency: isDigestFrequency(rawFreq) ? rawFreq : 'daily',
    lastDigestAt: row.last_digest_at === null ? null : String(row.last_digest_at),
    lastSyncAt: row.last_sync_at === null ? null : String(row.last_sync_at),
    emailEnabled: Number(row.email_enabled) === 1,
    emailTo: row.email_to === null ? null : String(row.email_to),
    emailVerified: Number(row.email_verified) === 1,
    telegramEnabled: Number(row.telegram_enabled) === 1,
    telegramChatId: row.telegram_chat_id === null ? null : String(row.telegram_chat_id),
    telegramLinkCode: row.telegram_link_code === null ? null : String(row.telegram_link_code),
    createdAt: String(row.created_at),
  };
}

function mapHighlightRow(row: Record<string, unknown>): HighlightWithBook {
  return {
    id: String(row.id),
    bookAsin: String(row.book_asin),
    bookTitle: String(row.book_title),
    bookAuthor: String(row.book_author),
    text: String(row.text),
    note: row.note === null ? null : String(row.note),
    location: row.location === null ? null : String(row.location),
    color: row.color === null ? null : String(row.color),
    createdAt: String(row.created_at),
    lastSentAt: row.last_sent_at === null ? null : String(row.last_sent_at),
    sendCount: Number(row.send_count),
  };
}
