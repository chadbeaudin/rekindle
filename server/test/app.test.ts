import { createHash } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { HighlightStore, StorageLimitError } from '../src/db.js';
import type { Notifier } from '../src/notifiers/types.js';
import { TelegramLinker } from '../src/telegram-linker.js';

describe('HTTP API integration', () => {
  let store: HighlightStore;
  let baseUrl: string;
  let closeServer: () => Promise<void>;
  let sendSpy: ReturnType<typeof vi.fn>;
  let emailCodeSender: ReturnType<typeof vi.fn<(recipient: string, code: string) => Promise<void>>>;

  beforeEach(async () => {
    store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 'admin-secret' });
    sendSpy = vi.fn().mockResolvedValue(undefined);
    emailCodeSender = vi.fn<(recipient: string, code: string) => Promise<void>>().mockResolvedValue(undefined);
    const notifier: Notifier = { name: 'telegram', send: sendSpy };
    const config: AppConfig = {
      port: 0,
      apiToken: 'admin-secret',
      dbPath: ':memory:',
      digestCron: '0 8 * * *',
      digestCount: 3,
      digestFrequency: 'daily',
      email: { host: 'smtp.test', port: 587, secure: false, user: '', pass: '', from: 'a@b.com' },
    };

    const telegramLinker = new TelegramLinker(
      'bot-token',
      store,
      async () => new Response(JSON.stringify({ ok: true, result: [] })),
    );
    const server = createAppServer({ config, store, telegramLinker, notifierFactory: () => [notifier], emailCodeSender });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    await closeServer();
    store.close();
  });

  it('enforces bearer auth on /api/* and serves health and UI with security headers', async () => {
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
    const ui = await fetch(`${baseUrl}/`);
    expect(ui.status).toBe(200);
    expect(ui.headers.get('x-frame-options')).toBe('DENY');
    expect(ui.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ui.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await fetch(`${baseUrl}/api/stats`)).status).toBe(401);
  });

  it('rejects malformed or multi-recipient email addresses and rate-limits manual digests', async () => {
    const adminHeaders = {
      Authorization: 'Bearer admin-secret',
      'Content-Type': 'application/json',
    };

    for (const badEmail of ['a@b.com,c@d.com', 'a@b.com\r\nBcc:x@y.com', '"Name" <a@b.com>']) {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ emailTo: badEmail }),
      });
      expect(res.status).toBe(400);
    }

    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${baseUrl}/api/digest/send`, {
        method: 'POST',
        headers: adminHeaders,
      });
      expect(res.status).toBe(200);
    }
    const throttled = await fetch(`${baseUrl}/api/digest/send`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(throttled.status).toBe(429);
  });

  it('supports admin user creation, isolated per-user sync, settings, and digest delivery', async () => {
    const adminHeaders = {
      Authorization: 'Bearer admin-secret',
      'Content-Type': 'application/json',
    };

    const createRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ username: 'Chad' }),
    });
    expect(createRes.status).toBe(201);
    const jamie = (await createRes.json()) as { id: string; username: string; token: string };
    expect(jamie.username).toBe('chad');

    const dupRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ username: 'chad' }),
    });
    expect(dupRes.status).toBe(409);

    const jamieHeaders = {
      Authorization: `Bearer ${jamie.token}`,
      'Content-Type': 'application/json',
    };

    // Non-admin cannot access admin endpoints
    expect((await fetch(`${baseUrl}/api/admin/users`, { headers: jamieHeaders })).status).toBe(403);

    // User checks /api/me and updates settings
    const meRes = await fetch(`${baseUrl}/api/me`, { headers: jamieHeaders });
    expect(meRes.status).toBe(200);
    const me = await meRes.json();
    expect(me.user.username).toBe('chad');
    expect(me.capabilities.emailAvailable).toBe(true);

    const setRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: jamieHeaders,
      body: JSON.stringify({
        digestCount: 4,
        digestFrequency: 'every_3_days',
        emailEnabled: true,
        emailTo: 'jamie@example.com',
      }),
    });
    expect(setRes.status).toBe(200);
    expect(await setRes.json()).toMatchObject({
      digestCount: 4,
      digestFrequency: 'every_3_days',
      emailEnabled: true,
      emailTo: 'jamie@example.com',
    });

    // Jamie syncs highlights; admin should not see them
    const syncRes = await fetch(`${baseUrl}/api/sync`, {
      method: 'POST',
      headers: jamieHeaders,
      body: JSON.stringify({
        books: [
          {
            asin: 'B099',
            title: 'Designing Data-Intensive Applications',
            author: 'Martin Kleppmann',
            highlights: [{ text: 'Reliability means continuing to work correctly.' }],
          },
        ],
      }),
    });
    expect(syncRes.status).toBe(200);

    const jamieList = await (await fetch(`${baseUrl}/api/highlights`, { headers: jamieHeaders })).json();
    const adminList = await (await fetch(`${baseUrl}/api/highlights`, { headers: adminHeaders })).json();
    expect(jamieList).toHaveLength(1);
    expect(adminList).toHaveLength(0);

    // Jamie triggers digest
    const digestRes = await fetch(`${baseUrl}/api/digest/send`, {
      method: 'POST',
      headers: jamieHeaders,
    });
    expect(digestRes.status).toBe(200);
    expect((await digestRes.json()).highlightsSent).toBe(1);
    expect(sendSpy).toHaveBeenCalledOnce();
  });

  function post(path: string, token: string, body: unknown = {}): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function rawRequestStatus(path: string): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
      request({ host: '127.0.0.1', port: Number(new URL(baseUrl).port), path }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on('error', reject)
        .end();
    });
  }

  it('answers 400 to unparseable request targets and keeps serving', async () => {
    for (const path of ['//', '//[', '/\\']) {
      expect(await rawRequestStatus(path)).toBe(400);
    }
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
  });

  it('answers 500 and keeps serving when a request fails unexpectedly', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    vi.spyOn(store, 'getUserByToken').mockImplementationOnce(() => {
      throw new Error('disk I/O error');
    });
    const res = await post('/api/digest/send', 'admin-secret');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal error' });
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
  });

  it('serves a CSP that allows exactly the inline script on the page', async () => {
    const ui = await fetch(`${baseUrl}/`);
    const scripts = [...(await ui.text()).matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    expect(scripts).toHaveLength(1);
    const hash = createHash('sha256').update(scripts[0][1]).digest('base64');
    const scriptSrc = ui.headers.get('content-security-policy')?.match(/script-src ([^;]+)/)?.[1];
    expect(scriptSrc).toBe(`'sha256-${hash}'`);
  });

  it('never lists passwords and lets the admin reset one', async () => {
    const alex = store.createUser('alex');
    const list = await fetch(`${baseUrl}/api/admin/users`, { headers: { Authorization: 'Bearer admin-secret' } });
    const listed = await list.text();
    expect(listed).toContain('alex');
    expect(listed).not.toContain(alex.token);
    expect(listed).not.toContain('token');

    expect((await post(`/api/admin/users/${alex.id}/reset-password`, alex.token)).status).toBe(403);
    expect((await post('/api/admin/users/admin/reset-password', 'admin-secret')).status).toBe(404);

    const reset = await post(`/api/admin/users/${alex.id}/reset-password`, 'admin-secret');
    const { token } = (await reset.json()) as { token: string };
    expect((await post('/api/settings', alex.token)).status).toBe(401);
    expect((await post('/api/settings', token)).status).toBe(200);
  });

  it('confirms an email address with the emailed code and only sends a code when the address changes', async () => {
    const alex = store.createUser('alex');
    const saved = await post('/api/settings', alex.token, { emailEnabled: true, emailTo: 'alex@example.com' });
    expect(await saved.json()).toMatchObject({ emailVerified: false, emailCodeFailed: false });
    await post('/api/settings', alex.token, { emailTo: 'alex@example.com' });
    expect(emailCodeSender).toHaveBeenCalledOnce();

    const [recipient, code] = emailCodeSender.mock.calls[0];
    expect(recipient).toBe('alex@example.com');
    const wrongCode = code === '000000' ? '111111' : '000000';
    expect((await post('/api/email/verify', alex.token, { code: wrongCode })).status).toBe(400);

    const verified = await post('/api/email/verify', alex.token, { code });
    expect(await verified.json()).toMatchObject({ emailVerified: true });
    expect((await post('/api/email/resend', alex.token)).status).toBe(400);
  });

  it('reports a failed confirmation email, allows a resend, and rate-limits codes', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    emailCodeSender.mockRejectedValueOnce(new Error('domain is not verified'));
    const alex = store.createUser('alex');
    const saved = await post('/api/settings', alex.token, { emailTo: 'alex@example.com' });
    expect(await saved.json()).toMatchObject({ emailTo: 'alex@example.com', emailCodeFailed: true });

    for (let i = 0; i < 4; i += 1) {
      expect((await post('/api/email/resend', alex.token)).status).toBe(200);
    }
    expect((await post('/api/email/resend', alex.token)).status).toBe(429);
    expect((await post('/api/settings', alex.token, { emailTo: 'other@example.com' })).status).toBe(429);
    expect(store.getUserById(alex.id)?.emailTo).toBe('alex@example.com');
  });

  it('clips oversized fields on sync', async () => {
    const alex = store.createUser('alex');
    const res = await post('/api/sync', alex.token, {
      books: [{ asin: 'B1', title: 'T'.repeat(5_000), author: 'A', highlights: [{ text: 'x'.repeat(30_000) }] }],
    });
    expect(res.status).toBe(200);
    const [highlight] = store.listHighlights(alex.id);
    expect(highlight.text).toHaveLength(20_000);
    expect(highlight.bookTitle).toHaveLength(1_000);
  });

  it('answers 413 when a sync exceeds the storage limit', async () => {
    vi.spyOn(store, 'syncBooks').mockImplementationOnce(() => {
      throw new StorageLimitError();
    });
    expect((await post('/api/sync', 'admin-secret', { books: [] })).status).toBe(413);
  });

  it.each([
    { path: '/api/sync', limit: 30 },
    { path: '/api/telegram/verify', limit: 20 },
  ])('rate-limits $path per user', async ({ path, limit }) => {
    const alex = store.createUser('alex');
    for (let i = 0; i < limit; i += 1) {
      expect((await post(path, alex.token, { books: [] })).status).toBe(200);
    }
    expect((await post(path, alex.token, { books: [] })).status).toBe(429);
    expect((await post(path, 'admin-secret', { books: [] })).status).toBe(200);
  });

  it('answers 400 on invalid JSON, 413 on oversized non-sync bodies, and hides internal 500 messages', async () => {
    const invalidJson = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-secret', 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({ error: 'Invalid JSON body' });

    const oversized = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(70_000) }),
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({ error: 'Payload too large' });

    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    vi.spyOn(store, 'listBooks').mockImplementationOnce(() => {
      throw new Error('SQLITE_CORRUPT: /data/rekindle.db');
    });
    const boom = await fetch(`${baseUrl}/api/books`, {
      headers: { Authorization: 'Bearer admin-secret' },
    });
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({ error: 'Internal error' });
  });
});
