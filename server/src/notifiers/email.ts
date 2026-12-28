import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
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

export function smtpOptions(config: EmailConfig): SMTPTransport.Options {
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
  };
}

function createMailSender(config: EmailConfig): MailSender {
  return nodemailer.createTransport(smtpOptions(config));
}

export async function sendEmailCode(
  config: EmailConfig,
  recipient: string,
  code: string,
  sender: MailSender = createMailSender(config),
): Promise<void> {
  const text = `Your Rekindle confirmation code is ${code}. It expires in 30 minutes.\n\nIf you didn't ask for this, you can ignore this email.`;
  await sender.sendMail({
    from: config.from,
    to: recipient,
    subject: 'Confirm your email for Rekindle',
    text,
    html: `<p>Your Rekindle confirmation code is <strong>${code}</strong>. It expires in 30 minutes.</p><p>If you didn't ask for this, you can ignore this email.</p>`,
  });
}

export class EmailNotifier implements Notifier {
  readonly name = 'email';
  private readonly sender: MailSender;

  constructor(
    private readonly config: EmailConfig,
    private readonly recipient: string,
    sender?: MailSender,
  ) {
    this.sender = sender ?? createMailSender(config);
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
