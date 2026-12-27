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

  it('generates deep link URL and links user from /start <code> update', async () => {
    const alex = store.createUser('Alex');
    let sentWelcome = false;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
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
            result: [{ update_id: 42, message: { text: `/start ${code}`, chat: { id: 555123 } } }],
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
  });
});
