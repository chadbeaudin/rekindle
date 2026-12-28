import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AppConfig } from './config.js';
import {
  ADMIN_USER_ID,
  isDigestFrequency,
  type HighlightStore,
  type SyncBookInput,
  type UserRecord,
} from './db.js';
import { buildNotifiersForUser, runDigest } from './digest.js';
import type { Notifier } from './notifiers/types.js';
import { RateLimiter } from './rate-limit.js';
import type { TelegramLinker } from './telegram-linker.js';
import { renderUiHtml } from './ui.js';

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const UI_SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

export interface AppDependencies {
  config: AppConfig;
  store: HighlightStore;
  telegramLinker?: TelegramLinker;
  notifierFactory?: (user: UserRecord) => Notifier[];
  digestRateLimitPerHour?: number;
  authFailLimitPer15Min?: number;
}

function getClientIp(req: IncomingMessage): string {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  });
  res.end(body);
}

function authenticateUser(
  req: IncomingMessage,
  store: HighlightStore,
  requireAuth: boolean,
): UserRecord | null {
  if (!requireAuth) {
    return store.getUserById(ADMIN_USER_ID);
  }
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return store.getUserByToken(token);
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
      .filter(
        (h): h is Record<string, unknown> =>
          Boolean(h) && typeof h === 'object' && typeof (h as Record<string, unknown>).text === 'string',
      )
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

function formatUserSettings(user: UserRecord) {
  return {
    digestCount: user.digestCount,
    digestFrequency: user.digestFrequency,
    emailEnabled: user.emailEnabled,
    emailTo: user.emailTo,
    telegramEnabled: user.telegramEnabled,
    telegramConnected: Boolean(user.telegramChatId),
  };
}

export function createAppServer({
  config,
  store,
  telegramLinker,
  notifierFactory = (u) => buildNotifiersForUser(config, u),
  digestRateLimitPerHour = 5,
  authFailLimitPer15Min = 20,
}: AppDependencies): Server {
  const requireAuth = Boolean(config.apiToken);
  const digestLimiter = new RateLimiter(digestRateLimitPerHour, 60 * 60 * 1000);
  const authFailLimiter = new RateLimiter(authFailLimitPer15Min, 15 * 60 * 1000);

  return createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, UI_SECURITY_HEADERS);
      res.end(renderUiHtml(requireAuth));
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const user = authenticateUser(req, store, requireAuth);
      if (!user) {
        const ip = getClientIp(req);
        if (!authFailLimiter.allow(ip)) {
          sendJson(res, 429, { error: 'Too many failed attempts. Please try again later.' });
          return;
        }
        const header = req.headers.authorization;
        const providedLen = header?.startsWith('Bearer ') ? header.slice(7).trim().length : 0;
        console.log(`[rekindle] 401 ${method} ${url.pathname} (hasAuth=${Boolean(header)}, providedLen=${providedLen})`);
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      try {
        if (method === 'GET' && url.pathname === '/api/me') {
          const botUsername = telegramLinker ? await telegramLinker.getBotUsername() : null;
          sendJson(res, 200, {
            user: {
              id: user.id,
              username: user.username,
              name: user.name,
              isAdmin: user.isAdmin,
              ...formatUserSettings(user),
              lastSyncAt: user.lastSyncAt,
            },
            capabilities: {
              emailAvailable: Boolean(config.email),
              telegramAvailable: Boolean(config.telegram),
              telegramBotUsername: botUsername,
            },
          });
          return;
        }

        if (method === 'POST' && url.pathname === '/api/sync') {
          const body = await readJsonBody(req);
          const books = validateSyncPayload(body);
          if (!books) {
            sendJson(res, 400, { error: 'Invalid payload: expected { books: [...] }' });
            return;
          }
          const result = store.syncBooks(user.id, books);
          console.log(
            `[rekindle] sync (${user.name}): ${result.booksSynced} books (+${result.highlightsAdded} highlights, total ${result.totalHighlights})`,
          );
          sendJson(res, 200, result);
          return;
        }

        if (method === 'GET' && url.pathname === '/api/highlights') {
          const q = url.searchParams.get('q') ?? undefined;
          const bookAsin = url.searchParams.get('book') ?? undefined;
          const limitParam = url.searchParams.get('limit');
          const limit = limitParam ? Number(limitParam) : undefined;
          sendJson(res, 200, store.listHighlights(user.id, { q, bookAsin, limit }));
          return;
        }

        if (method === 'GET' && url.pathname === '/api/books') {
          sendJson(res, 200, store.listBooks(user.id));
          return;
        }

        if (method === 'GET' && url.pathname === '/api/stats') {
          sendJson(res, 200, store.getStats(user.id));
          return;
        }

        if (method === 'GET' && url.pathname === '/api/settings') {
          sendJson(res, 200, formatUserSettings(user));
          return;
        }

        if (method === 'POST' && url.pathname === '/api/settings') {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const patch: Parameters<HighlightStore['updateUserSettings']>[1] = {};

          if (body.digestCount !== undefined) {
            const count = Number(body.digestCount);
            if (!Number.isFinite(count) || count < 1 || count > 50) {
              sendJson(res, 400, { error: 'digestCount must be between 1 and 50' });
              return;
            }
            patch.digestCount = count;
          }
          if (body.digestFrequency !== undefined) {
            if (!isDigestFrequency(body.digestFrequency)) {
              sendJson(res, 400, { error: 'Invalid digestFrequency' });
              return;
            }
            patch.digestFrequency = body.digestFrequency;
          }
          if (body.emailEnabled !== undefined) {
            patch.emailEnabled = Boolean(body.emailEnabled);
          }
          if (body.emailTo !== undefined) {
            const email = typeof body.emailTo === 'string' ? body.emailTo.trim() : '';
            if (email && !EMAIL_RE.test(email)) {
              sendJson(res, 400, { error: 'Please enter a valid email address' });
              return;
            }
            patch.emailTo = email || null;
          }
          if (body.telegramEnabled !== undefined) {
            patch.telegramEnabled = Boolean(body.telegramEnabled);
          }

          const updated = store.updateUserSettings(user.id, patch)!;
          sendJson(res, 200, formatUserSettings(updated));
          return;
        }

        if (method === 'POST' && url.pathname === '/api/telegram/link-url') {
          if (!telegramLinker) {
            sendJson(res, 400, { error: 'Telegram is not configured on this server' });
            return;
          }
          const info = await telegramLinker.createLinkUrl(user.id);
          if (!info) {
            sendJson(res, 502, { error: 'Could not reach Telegram to look up bot username' });
            return;
          }
          sendJson(res, 200, info);
          return;
        }

        if (method === 'POST' && url.pathname === '/api/telegram/verify') {
          if (!telegramLinker) {
            sendJson(res, 400, { error: 'Telegram is not configured on this server' });
            return;
          }
          const connected = await telegramLinker.checkAndLinkUser(user.id);
          const refreshed = store.getUserById(user.id)!;
          sendJson(res, 200, { connected, ...formatUserSettings(refreshed) });
          return;
        }

        if (method === 'POST' && url.pathname === '/api/digest/send') {
          if (!digestLimiter.allow(user.id)) {
            sendJson(res, 429, { error: 'Too many manual digests. Try again in an hour.' });
            return;
          }
          const notifiers = notifierFactory(user);
          const result = await runDigest(store, user.id, notifiers, user.digestCount);
          console.log(`[rekindle] digest (${user.username}): ${JSON.stringify(result)}`);
          sendJson(res, 200, result);
          return;
        }

        if (url.pathname.startsWith('/api/admin/')) {
          if (!user.isAdmin) {
            sendJson(res, 403, { error: 'Admin access required' });
            return;
          }

          if (method === 'GET' && url.pathname === '/api/admin/users') {
            sendJson(res, 200, store.listUserSummaries());
            return;
          }

          if (method === 'POST' && url.pathname === '/api/admin/users') {
            const body = (await readJsonBody(req)) as Record<string, unknown>;
            const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
            const rawName = typeof body.name === 'string' ? body.name.trim() : undefined;
            if (!rawUsername) {
              sendJson(res, 400, { error: 'Username is required' });
              return;
            }
            try {
              const created = store.createUser(rawUsername, rawName);
              sendJson(res, 201, {
                id: created.id,
                username: created.username,
                name: created.name,
                token: created.token,
                createdAt: created.createdAt,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Invalid user';
              sendJson(res, msg.includes('already taken') ? 409 : 400, { error: msg });
            }
            return;
          }

          if (method === 'DELETE' && url.pathname.startsWith('/api/admin/users/')) {
            const targetId = decodeURIComponent(url.pathname.slice('/api/admin/users/'.length));
            if (!targetId || targetId === ADMIN_USER_ID) {
              sendJson(res, 400, { error: 'Cannot delete admin user' });
              return;
            }
            const deleted = store.deleteUser(targetId);
            if (!deleted) {
              sendJson(res, 404, { error: 'User not found' });
              return;
            }
            sendJson(res, 200, { deleted: true });
            return;
          }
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
