import nodemailer from 'nodemailer';
import type { EmailConfig } from '../config.js';
import type { HighlightWithBook } from '../db.js';
import { formatHtmlEmail, formatPlainText } from '../digest.js';
import type { Notifier } from './types.js';

export interface MailSender {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
}

export class EmailNotifier implements Notifier {
  readonly name = 'email';
  private readonly sender: MailSender;

  constructor(
    private readonly config: EmailConfig,
    private readonly recipient: string,
    sender?: MailSender,
  ) {
    this.sender =
      sender ??
      nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      });
  }

  async send(highlights: HighlightWithBook[]): Promise<void> {
    const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    await this.sender.sendMail({
      from: this.config.from,
      to: this.recipient,
      subject: `Rekindle Daily Highlights — ${date}`,
      text: formatPlainText(highlights),
      html: formatHtmlEmail(highlights),
    });
  }
}
