import type { HighlightWithBook } from '../db.js';
import { formatTelegramMessages } from '../digest.js';
import type { Notifier } from './types.js';

const TELEGRAM_TIMEOUT_MS = 10_000;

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
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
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
