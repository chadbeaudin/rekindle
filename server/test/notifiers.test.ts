import { describe, expect, it, vi } from 'vitest';
import type { HighlightWithBook } from '../src/db.js';
import { EmailNotifier } from '../src/notifiers/email.js';
import { SmsNotifier } from '../src/notifiers/sms.js';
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
  it('EmailNotifier sends formatted subject, text, and html', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const notifier = new EmailNotifier(
      {
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        user: 'u',
        pass: 'p',
        from: 'rekindle@example.com',
        to: 'me@example.com',
      },
      { sendMail },
    );

    await notifier.send(sample);
    expect(sendMail).toHaveBeenCalledOnce();
    const arg = sendMail.mock.calls[0][0];
    expect(arg.from).toBe('rekindle@example.com');
    expect(arg.to).toBe('me@example.com');
    expect(arg.html).toContain('Atomic Habits');
  });

  it('TelegramNotifier POSTs HTML payload to Telegram Bot API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const notifier = new TelegramNotifier({ botToken: '123:ABC', chatId: '999' }, fetchMock as typeof fetch);

    await notifier.send(sample);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bot123:ABC/sendMessage');
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe('999');
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('Atomic Habits');
  });

  it('SmsNotifier POSTs form-encoded body with Basic auth to Twilio', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    const notifier = new SmsNotifier(
      { accountSid: 'AC123', authToken: 'secret', from: '+15550001111', to: '+15550002222' },
      fetchMock as typeof fetch,
    );

    await notifier.send(sample);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('AC123:secret').toString('base64')}`);
    expect(String(init.body)).toContain('From=%2B15550001111');
    expect(String(init.body)).toContain('To=%2B15550002222');
  });

  it('throws on non-2xx responses from Telegram and Twilio', async () => {
    const failFetch = vi.fn(async () => new Response('bad request', { status: 400 }));
    const tg = new TelegramNotifier({ botToken: 't', chatId: 'c' }, failFetch as typeof fetch);
    const sms = new SmsNotifier(
      { accountSid: 'AC', authToken: 's', from: '+1', to: '+2' },
      failFetch as typeof fetch,
    );

    await expect(tg.send(sample)).rejects.toThrow('Telegram API 400');
    await expect(sms.send(sample)).rejects.toThrow('Twilio API 400');
  });
});
