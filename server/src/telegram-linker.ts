import type { HighlightStore, UserRecord } from './db.js';

interface TelegramUpdate {
  update_id: number;
  message?: {
    text?: string;
    chat?: { id: number | string; type?: string };
  };
}

const TELEGRAM_TIMEOUT_MS = 10_000;

export class TelegramLinker {
  private cachedUsername: string | null = null;

  constructor(
    private readonly botToken: string,
    private readonly store: HighlightStore,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getBotUsername(): Promise<string | null> {
    if (this.cachedUsername) return this.cachedUsername;
    try {
      const res = await this.fetchImpl(`https://api.telegram.org/bot${this.botToken}/getMe`, {
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ok?: boolean; result?: { username?: string } };
      if (data.ok && data.result?.username) {
        this.cachedUsername = data.result.username;
        return this.cachedUsername;
      }
      return null;
    } catch {
      return null;
    }
  }

  async createLinkUrl(userId: string): Promise<{ url: string; code: string; botUsername: string } | null> {
    const botUsername = await this.getBotUsername();
    if (!botUsername) return null;
    const code = this.store.getOrCreateTelegramLinkCode(userId);
    return {
      url: `https://t.me/${botUsername}?start=${code}`,
      code,
      botUsername,
    };
  }

  async checkAndLinkUser(userId: string): Promise<boolean> {
    const user = this.store.getUserById(userId);
    if (!user) return false;
    if (user.telegramChatId && !user.telegramLinkCode) return true;

    const lastOffset = Number(this.store.getMeta('telegram_update_offset') || '0');
    const url = new URL(`https://api.telegram.org/bot${this.botToken}/getUpdates`);
    if (lastOffset > 0) url.searchParams.set('offset', String(lastOffset));

    const res = await this.fetchImpl(url.toString(), {
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Telegram getUpdates ${res.status}`);
    }

    const data = (await res.json()) as { ok?: boolean; result?: TelegramUpdate[] };
    const updates = data.result ?? [];
    let maxUpdateId = lastOffset - 1;
    let linkedTarget: UserRecord | null = null;

    for (const update of updates) {
      if (update.update_id > maxUpdateId) maxUpdateId = update.update_id;
      const text = update.message?.text?.trim() ?? '';
      const chat = update.message?.chat;
      if (!chat?.id || chat.type !== 'private' || !text.startsWith('/start')) continue;

      const code = text.split(/\s+/)[1]?.trim();
      if (!code) continue;

      const linked = this.store.linkTelegramByCode(code, String(chat.id));
      if (linked) {
        await this.sendWelcome(String(chat.id), linked.name);
        if (linked.id === userId) {
          linkedTarget = linked;
        }
      }
    }

    if (maxUpdateId >= lastOffset) {
      this.store.setMeta('telegram_update_offset', String(maxUpdateId + 1));
    }

    return Boolean(linkedTarget) || Boolean(this.store.getUserById(userId)?.telegramChatId);
  }

  private async sendWelcome(chatId: string, name: string): Promise<void> {
    try {
      await this.fetchImpl(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
        body: JSON.stringify({
          chat_id: chatId,
          text: `Connected to Rekindle for ${name}. Your Kindle highlights will be delivered here.`,
        }),
      });
    } catch {
      // non-fatal
    }
  }
}
