import type { HighlightWithBook } from '../db.js';
import { formatTelegramMessages } from '../digest.js';
import type { Notifier } from './types.js';

export class TelegramNotifier implements Notifier {
  readonly name = 'telegram';

  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(highlights: HighlightWithBook[]): Promise<void> {
    const chunks = formatTelegramMessages(highlights);
    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;

    for (const text of chunks) {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Telegram API ${res.status}: ${body}`);
      }
    }
  }
}
