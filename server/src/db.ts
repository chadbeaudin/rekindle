import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

export function highlightId(bookAsin: string, text: string, location?: string | null): string {
  return createHash('sha256')
    .update(`${bookAsin}|${text.trim()}|${(location ?? '').trim()}`)
    .digest('hex')
    .slice(0, 24);
}

export class HighlightStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS books (
        asin TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS highlights (
        id TEXT PRIMARY KEY,
        book_asin TEXT NOT NULL REFERENCES books(asin) ON DELETE CASCADE,
        text TEXT NOT NULL,
        note TEXT,
        location TEXT,
        color TEXT,
        created_at TEXT NOT NULL,
        last_sent_at TEXT,
        send_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_asin);
      CREATE INDEX IF NOT EXISTS idx_highlights_digest ON highlights(send_count, last_sent_at);

      CREATE TABLE IF NOT EXISTS sync_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  syncBooks(books: SyncBookInput[]): SyncResult {
    const now = new Date().toISOString();
    const upsertBook = this.db.prepare(`
      INSERT INTO books (asin, title, author, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(asin) DO UPDATE SET
        title = excluded.title,
        author = excluded.author,
        updated_at = excluded.updated_at
    `);

    const insertHighlight = this.db.prepare(`
      INSERT INTO highlights (id, book_asin, text, note, location, color, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        note = COALESCE(excluded.note, highlights.note),
        color = COALESCE(excluded.color, highlights.color)
    `);

    const existsStmt = this.db.prepare('SELECT 1 FROM highlights WHERE id = ?');
    const upsertMeta = this.db.prepare(`
      INSERT INTO sync_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    let highlightsAdded = 0;

    this.db.exec('BEGIN');
    try {
      for (const book of books) {
        const asin = book.asin.trim();
        if (!asin) continue;
        upsertBook.run(asin, book.title.trim() || 'Untitled', book.author.trim() || 'Unknown', now);

        for (const h of book.highlights) {
          const text = h.text.trim();
          if (!text) continue;
          const id = highlightId(asin, text, h.location);
          const alreadyExists = existsStmt.get(id) !== undefined;
          insertHighlight.run(
            id,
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
      upsertMeta.run('last_sync_at', now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const stats = this.getStats();
    return {
      booksSynced: books.length,
      highlightsAdded,
      totalBooks: stats.totalBooks,
      totalHighlights: stats.totalHighlights,
      syncedAt: now,
    };
  }

  listHighlights(opts: { q?: string; bookAsin?: string; limit?: number } = {}): HighlightWithBook[] {
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (opts.bookAsin) {
      conditions.push('h.book_asin = ?');
      params.push(opts.bookAsin);
    }

    if (opts.q?.trim()) {
      const pattern = `%${opts.q.trim()}%`;
      conditions.push('(h.text LIKE ? OR h.note LIKE ? OR b.title LIKE ? OR b.author LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
    params.push(limit);

    const rows = this.db
      .prepare(`
        SELECT
          h.id, h.book_asin, b.title AS book_title, b.author AS book_author,
          h.text, h.note, h.location, h.color, h.created_at, h.last_sent_at, h.send_count
        FROM highlights h
        JOIN books b ON b.asin = h.book_asin
        ${where}
        ORDER BY h.created_at DESC, b.title ASC
        LIMIT ?
      `)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapHighlightRow);
  }

  listBooks(): BookSummary[] {
    const rows = this.db
      .prepare(`
        SELECT b.asin, b.title, b.author, b.updated_at, COUNT(h.id) AS highlight_count
        FROM books b
        LEFT JOIN highlights h ON h.book_asin = b.asin
        GROUP BY b.asin
        ORDER BY b.title ASC
      `)
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      asin: String(row.asin),
      title: String(row.title),
      author: String(row.author),
      highlightCount: Number(row.highlight_count),
      updatedAt: String(row.updated_at),
    }));
  }

  pickDigestHighlights(count: number): HighlightWithBook[] {
    const rows = this.db
      .prepare(`
        SELECT
          h.id, h.book_asin, b.title AS book_title, b.author AS book_author,
          h.text, h.note, h.location, h.color, h.created_at, h.last_sent_at, h.send_count
        FROM highlights h
        JOIN books b ON b.asin = h.book_asin
        ORDER BY h.send_count ASC, h.last_sent_at IS NOT NULL ASC, h.last_sent_at ASC, RANDOM()
        LIMIT ?
      `)
      .all(Math.max(1, count)) as Array<Record<string, unknown>>;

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

  getStats(): Stats {
    const bookRow = this.db.prepare('SELECT COUNT(*) AS count FROM books').get() as { count: number };
    const hlRow = this.db.prepare('SELECT COUNT(*) AS count FROM highlights').get() as { count: number };
    const syncRow = this.db.prepare("SELECT value FROM sync_meta WHERE key = 'last_sync_at'").get() as
      | { value: string }
      | undefined;

    return {
      totalBooks: Number(bookRow.count),
      totalHighlights: Number(hlRow.count),
      lastSyncAt: syncRow?.value ?? null,
    };
  }

  getDigestCount(fallback: number): number {
    const row = this.db.prepare("SELECT value FROM sync_meta WHERE key = 'digest_count'").get() as
      | { value: string }
      | undefined;
    const parsed = row ? Number(row.value) : NaN;
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 50 ? parsed : fallback;
  }

  setDigestCount(count: number): number {
    const clamped = Math.min(50, Math.max(1, Math.round(count)));
    this.db
      .prepare(`
        INSERT INTO sync_meta (key, value) VALUES ('digest_count', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `)
      .run(String(clamped));
    return clamped;
  }

  close(): void {
    this.db.close();
  }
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
