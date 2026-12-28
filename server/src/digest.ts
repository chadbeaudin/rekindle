import type { AppConfig } from './config.js';
import type { HighlightStore, HighlightWithBook, UserRecord } from './db.js';
import { EmailNotifier } from './notifiers/email.js';
import { TelegramNotifier } from './notifiers/telegram.js';
import type { Notifier } from './notifiers/types.js';

export interface DeliveryResult {
  channel: string;
  ok: boolean;
  error?: string;
}

export interface DigestRunResult {
  highlightsSent: number;
  results: DeliveryResult[];
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatPlainText(highlights: HighlightWithBook[]): string {
  return highlights
    .map((h) => {
      const lines = [`"${h.text}"`, `— ${h.bookTitle} (${h.bookAuthor})`];
      if (h.note) lines.push(`Note: ${h.note}`);
      return lines.join('\n');
    })
    .join('\n\n---\n\n');
}

export function formatHtmlEmail(highlights: HighlightWithBook[]): string {
  const items = highlights
    .map((h) => {
      const noteBlock = h.note
        ? `<p style="margin:8px 0 0;font-size:13px;color:#94a3b8;font-style:italic;">Note: ${escapeHtml(h.note)}</p>`
        : '';
      const meta = [h.bookAuthor, h.location].filter(Boolean).join(' · ');
      return `
        <div style="margin:0 0 20px;padding:16px 20px;background:#1e2433;border-left:3px solid #f59e0b;border-radius:6px;">
          <p style="margin:0;font-size:16px;line-height:1.6;color:#f8fafc;">&ldquo;${escapeHtml(h.text)}&rdquo;</p>
          ${noteBlock}
          <p style="margin:10px 0 0;font-size:13px;color:#cbd5e1;"><strong>${escapeHtml(h.bookTitle)}</strong> — ${escapeHtml(meta)}</p>
        </div>
      `;
    })
    .join('');

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#0f141e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;">
      <h1 style="margin:0 0 20px;font-size:20px;color:#f59e0b;">Rekindle Daily Highlights</h1>
      ${items}
    </div>
  </body>
</html>`;
}

const TELEGRAM_MAX_LENGTH = 4096;

export function formatTelegramMessages(highlights: HighlightWithBook[]): string[] {
  const header = '<b>Rekindle Daily Highlights</b>\n\n';
  const blocks = highlights.map((h) => {
    const parts = [
      `<blockquote>${escapeHtml(h.text)}</blockquote>`,
      `<b>${escapeHtml(h.bookTitle)}</b> — ${escapeHtml(h.bookAuthor)}`,
    ];
    if (h.note) {
      parts.push(`<i>Note: ${escapeHtml(h.note)}</i>`);
    }
    return parts.join('\n');
  });

  const chunks: string[] = [];
  let current = header;

  for (const block of blocks) {
    const separator = current === header ? '' : '\n\n';
    if (current.length + separator.length + block.length > TELEGRAM_MAX_LENGTH && current.length > 0) {
      chunks.push(current.trimEnd());
      current = block;
    } else {
      current += separator + block;
    }
  }

  if (current.trim().length > 0) {
    chunks.push(current.trimEnd());
  }

  return chunks;
}

export function buildNotifiersForUser(config: AppConfig, user: UserRecord): Notifier[] {
  const list: Notifier[] = [];
  if (config.email && user.emailEnabled && user.emailVerified && user.emailTo) {
    list.push(new EmailNotifier(config.email, user.emailTo));
  }
  if (config.telegram && user.telegramEnabled && user.telegramChatId) {
    list.push(new TelegramNotifier(config.telegram.botToken, user.telegramChatId));
  }
  return list;
}

export async function runDigest(
  store: HighlightStore,
  userId: string,
  notifiers: Notifier[],
  count: number,
): Promise<DigestRunResult> {
  if (notifiers.length === 0) {
    return { highlightsSent: 0, results: [] };
  }

  const highlights = store.pickDigestHighlights(userId, count);
  if (highlights.length === 0) {
    return { highlightsSent: 0, results: [] };
  }

  const settled = await Promise.allSettled(notifiers.map((n) => n.send(highlights)));
  const results: DeliveryResult[] = settled.map((outcome, i) => {
    if (outcome.status === 'fulfilled') {
      return { channel: notifiers[i].name, ok: true };
    }
    console.error(`[rekindle] ${notifiers[i].name} delivery failed:`, outcome.reason);
    return { channel: notifiers[i].name, ok: false, error: 'Delivery failed' };
  });

  const anySucceeded = results.some((r) => r.ok);
  if (anySucceeded) {
    store.markHighlightsSent(highlights.map((h) => h.id));
  }

  return {
    highlightsSent: anySucceeded ? highlights.length : 0,
    results,
  };
}
