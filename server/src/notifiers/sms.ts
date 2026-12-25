import type { SmsConfig } from '../config.js';
import type { HighlightWithBook } from '../db.js';
import { formatSms } from '../digest.js';
import type { Notifier } from './types.js';

export class SmsNotifier implements Notifier {
  readonly name = 'sms';

  constructor(
    private readonly config: SmsConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(highlights: HighlightWithBook[]): Promise<void> {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.config.accountSid}/Messages.json`;
    const auth = Buffer.from(`${this.config.accountSid}:${this.config.authToken}`).toString('base64');
    const body = new URLSearchParams({
      From: this.config.from,
      To: this.config.to,
      Body: formatSms(highlights),
    });

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Twilio API ${res.status}: ${text}`);
    }
  }
}
