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
    sendSpy = vi.fn().mockResolvedValue(undefined);
    const notifier: Notifier = { name: 'telegram', send: sendSpy };
    const config: AppConfig = {
      port: 0,
      apiToken: 'test-secret',
      dbPath: ':memory:',
      digestCron: '0 8 * * *',
      digestCount: 2,
    };

    const server = createAppServer({ config, store, notifiers: [notifier] });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    await closeServer();
    store.close();
  });

  it('enforces bearer auth on /api/* and serves health and UI publicly', async () => {
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);

    const ui = await fetch(`${baseUrl}/`);
    expect(ui.status).toBe(200);
    expect(await ui.text()).toContain('Rekindle');

    const unauth = await fetch(`${baseUrl}/api/stats`);
    expect(unauth.status).toBe(401);
  });

  it('syncs highlights, queries them, and sends a digest end-to-end', async () => {
    const authHeaders = {
      Authorization: 'Bearer test-secret',
      'Content-Type': 'application/json',
    };

    const syncRes = await fetch(`${baseUrl}/api/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        books: [
          {
            asin: 'B099',
            title: 'Designing Data-Intensive Applications',
            author: 'Martin Kleppmann',
            highlights: [
              { text: 'Reliability means continuing to work correctly even when things go wrong.' },
            ],
          },
        ],
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncData = await syncRes.json();
    expect(syncData.highlightsAdded).toBe(1);

    const listRes = await fetch(`${baseUrl}/api/highlights?q=Reliability`, { headers: authHeaders });
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list).toHaveLength(1);
    expect(list[0].bookTitle).toBe('Designing Data-Intensive Applications');

    const getSettings = await fetch(`${baseUrl}/api/settings`, { headers: authHeaders });
    expect(await getSettings.json()).toEqual({ digestCount: 2 });

    const setSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ digestCount: 3 }),
    });
    expect(setSettings.status).toBe(200);
    expect(await setSettings.json()).toEqual({ digestCount: 3 });

    const digestRes = await fetch(`${baseUrl}/api/digest/send`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(digestRes.status).toBe(200);
    const digest = await digestRes.json();
    expect(digest.highlightsSent).toBe(1);
    expect(sendSpy).toHaveBeenCalledOnce();
  });
});
