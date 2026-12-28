import { describe, expect, it, vi } from 'vitest';
import type { HighlightWithBook } from '../src/db.js';
import { EmailNotifier, sendEmailCode, smtpOptions } from '../src/notifiers/email.js';
import { TelegramNotifier } from '../src/notifiers/telegram.js';

const sample: HighlightWithBook[] = [
  {
    id: 'h1',
    bookAsin: 'B1',
    bookTitle: 'Atomic Habits',
    bookAuthor: 'James Clear',
    text: 'You do not rise to the level of your goals.',
    note: null,
    location: 'Location: 112',
    color: 'yellow',
    createdAt: '2026-01-01T00:00:00Z',
    lastSentAt: null,
    sendCount: 0,
  },
];

describe('notifiers', () => {
  it('EmailNotifier sends formatted subject, text, and html to recipient', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const notifier = new EmailNotifier(
      {
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        user: 'u',
        pass: 'p',
        from: 'rekindle@example.com',
      },
      'friend@example.com',
      { sendMail },
    );

    await notifier.send(sample);
    expect(sendMail).toHaveBeenCalledOnce();
    const arg = sendMail.mock.calls[0][0];
    expect(arg.from).toBe('rekindle@example.com');
    expect(arg.to).toBe('friend@example.com');
    expect(arg.html).toContain('Atomic Habits');
  });

  it('requires STARTTLS unless the connection already uses implicit TLS', () => {
    const config = { host: 'smtp.example.com', port: 587, secure: false, user: 'u', pass: 'p', from: 'r@example.com' };
    expect(smtpOptions(config)).toMatchObject({ secure: false, requireTLS: true });
    expect(smtpOptions({ ...config, port: 465, secure: true })).toMatchObject({ secure: true, requireTLS: false });
  });

  it('sends the confirmation code to the address being confirmed', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const config = { host: 'h', port: 587, secure: false, user: '', pass: '', from: 'rekindle@example.com' };
    await sendEmailCode(config, 'friend@example.com', '012345', { sendMail });
    expect(sendMail.mock.calls[0][0]).toMatchObject({
      to: 'friend@example.com',
      text: expect.stringContaining('012345'),
      html: expect.stringContaining('012345'),
    });
  });

  it('TelegramNotifier POSTs HTML payload to Telegram Bot API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const notifier = new TelegramNotifier('123:ABC', '999', fetchMock as typeof fetch);

    await notifier.send(sample);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bot123:ABC/sendMessage');
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe('999');
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('Atomic Habits');
  });

  it('throws on non-2xx responses from Telegram', async () => {
    const failFetch = vi.fn(async () => new Response('bad request', { status: 400 }));
    const tg = new TelegramNotifier('t', 'c', failFetch as typeof fetch);

    await expect(tg.send(sample)).rejects.toThrow('Telegram API 400');
  });
});
