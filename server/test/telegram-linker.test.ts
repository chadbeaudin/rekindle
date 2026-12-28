import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HighlightStore } from '../src/db.js';
import { TelegramLinker } from '../src/telegram-linker.js';

describe('TelegramLinker', () => {
  let store: HighlightStore;

  beforeEach(() => {
    store = new HighlightStore(':memory:');
    store.ensureAdminUser({ token: 'admin-tok' });
  });

  afterEach(() => {
    store.close();
  });

  it('generates deep link URL, passes timeout signals, and links private /start <code> updates', async () => {
    const alex = store.createUser('Alex');
    let sentWelcome = false;
    const signals: Array<AbortSignal | null | undefined> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      const url = String(input);
      if (url.endsWith('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'ChadRekindleBot' } }), {
          status: 200,
        });
      }
      if (url.includes('/getUpdates')) {
        const code = store.getOrCreateTelegramLinkCode(alex.id);
        return new Response(
          JSON.stringify({
            ok: true,
            result: [{ update_id: 42, message: { text: `/start ${code}`, chat: { id: 555123, type: 'private' } } }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/sendMessage')) {
        sentWelcome = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const linker = new TelegramLinker('bot-token', store, fetchMock as typeof fetch);
    const linkInfo = await linker.createLinkUrl(alex.id);
    expect(linkInfo?.url).toBe(`https://t.me/ChadRekindleBot?start=${linkInfo?.code}`);

    const connected = await linker.checkAndLinkUser(alex.id);
    expect(connected).toBe(true);
    expect(sentWelcome).toBe(true);
    expect(store.getUserById(alex.id)?.telegramChatId).toBe('555123');
    expect(store.getMeta('telegram_update_offset')).toBe('43');
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it('ignores /start commands sent from group chats', async () => {
    const alex = store.createUser('Alex');
    const code = store.getOrCreateTelegramLinkCode(alex.id);

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getUpdates')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [{ update_id: 10, message: { text: `/start ${code}`, chat: { id: -100999, type: 'group' } } }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const linker = new TelegramLinker('bot-token', store, fetchMock as typeof fetch);
    expect(await linker.checkAndLinkUser(alex.id)).toBe(false);
    expect(store.getUserById(alex.id)?.telegramChatId).toBeNull();
  });
});
