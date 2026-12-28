import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppServer } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { HighlightStore } from '../src/db.js';
import type { Notifier } from '../src/notifiers/types.js';

describe('HTTP API integration', () => {
  let store: HighlightStore;
  let baseUrl: string;
  let closeServer: () => Promise<void>;
  let sendSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 'admin-secret' });
    sendSpy = vi.fn().mockResolvedValue(undefined);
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

    const server = createAppServer({ config, store, notifierFactory: () => [notifier] });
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
});
