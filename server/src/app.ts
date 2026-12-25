import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { AppConfig } from './config.js';
import type { HighlightStore, SyncBookInput } from './db.js';
import { runDigest } from './digest.js';
import type { Notifier } from './notifiers/types.js';
import { renderUiHtml } from './ui.js';

const MAX_BODY_BYTES = 25 * 1024 * 1024;

export interface AppDependencies {
  config: AppConfig;
  store: HighlightStore;
  notifiers: Notifier[];
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body);
}

function isAuthorized(req: IncomingMessage, expectedToken: string): boolean {
  if (!expectedToken) return true;
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7));
  const expected = Buffer.from(expectedToken);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function validateSyncPayload(body: unknown): SyncBookInput[] | null {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { books?: unknown }).books)) {
    return null;
  }
  const books = (body as { books: unknown[] }).books;
  const valid: SyncBookInput[] = [];
  for (const item of books) {
    if (!item || typeof item !== 'object') return null;
    const b = item as Record<string, unknown>;
    if (typeof b.asin !== 'string' || typeof b.title !== 'string' || !Array.isArray(b.highlights)) {
      return null;
    }
    const highlights = b.highlights
      .filter((h): h is Record<string, unknown> => Boolean(h) && typeof h === 'object' && typeof (h as Record<string, unknown>).text === 'string')
      .map((h) => ({
        text: String(h.text),
        note: typeof h.note === 'string' ? h.note : null,
        location: typeof h.location === 'string' ? h.location : null,
        color: typeof h.color === 'string' ? h.color : null,
      }));
    valid.push({
      asin: b.asin,
      title: b.title,
      author: typeof b.author === 'string' ? b.author : 'Unknown',
      highlights,
    });
  }
  return valid;
}

export function createAppServer({ config, store, notifiers }: AppDependencies): Server {
  return createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      res.end();
      return;
    }

    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderUiHtml(Boolean(config.apiToken)));
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      if (!isAuthorized(req, config.apiToken)) {
        const header = req.headers.authorization;
        const providedLen = header?.startsWith('Bearer ') ? header.slice(7).length : 0;
        console.log(
          `[rekindle] 401 ${method} ${url.pathname} (hasAuth=${Boolean(header)}, providedLen=${providedLen}, expectedLen=${config.apiToken.length})`,
        );
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      try {
        if (method === 'POST' && url.pathname === '/api/sync') {
          const body = await readJsonBody(req);
          const books = validateSyncPayload(body);
          if (!books) {
            sendJson(res, 400, { error: 'Invalid payload: expected { books: [...] }' });
            return;
          }
          const result = store.syncBooks(books);
          console.log(
            `[rekindle] sync: ${result.booksSynced} books (+${result.highlightsAdded} highlights, total ${result.totalHighlights})`,
          );
          sendJson(res, 200, result);
          return;
        }

        if (method === 'GET' && url.pathname === '/api/highlights') {
          const q = url.searchParams.get('q') ?? undefined;
          const bookAsin = url.searchParams.get('book') ?? undefined;
          const limitParam = url.searchParams.get('limit');
          const limit = limitParam ? Number(limitParam) : undefined;
          sendJson(res, 200, store.listHighlights({ q, bookAsin, limit }));
          return;
        }

        if (method === 'GET' && url.pathname === '/api/books') {
          sendJson(res, 200, store.listBooks());
          return;
        }

        if (method === 'GET' && url.pathname === '/api/stats') {
          sendJson(res, 200, store.getStats());
          return;
        }

        if (method === 'GET' && url.pathname === '/api/settings') {
          sendJson(res, 200, { digestCount: store.getDigestCount(config.digestCount) });
          return;
        }

        if (method === 'POST' && url.pathname === '/api/settings') {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const count = Number(body.digestCount);
          if (!Number.isFinite(count) || count < 1 || count > 50) {
            sendJson(res, 400, { error: 'digestCount must be between 1 and 50' });
            return;
          }
          const saved = store.setDigestCount(count);
          sendJson(res, 200, { digestCount: saved });
          return;
        }

        if (method === 'POST' && url.pathname === '/api/digest/send') {
          const result = await runDigest(store, notifiers, store.getDigestCount(config.digestCount));
          sendJson(res, 200, result);
          return;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Internal error';
        sendJson(res, message === 'Payload too large' ? 413 : 500, { error: message });
        return;
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}
