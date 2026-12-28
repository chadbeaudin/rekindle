import { isDigestFrequency, type DigestFrequency } from './db.js';

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  defaultTo?: string;
}

export interface TelegramConfig {
  botToken: string;
  defaultChatId?: string;
}

export interface AppConfig {
  port: number;
  apiToken: string;
  dbPath: string;
  digestCron: string;
  digestCount: number;
  digestFrequency: DigestFrequency;
  timezone?: string;
  email?: EmailConfig;
  telegram?: TelegramConfig;
}

const MIN_API_TOKEN_LENGTH = 16;
const PLACEHOLDER_API_TOKENS = ['change-me-to-a-random-secret', 'replace-with-a-random-secret'];

function requireApiToken(value: string | undefined): string {
  const token = value?.trim() ?? '';
  if (token.length < MIN_API_TOKEN_LENGTH || PLACEHOLDER_API_TOKENS.includes(token)) {
    throw new Error(
      `API_TOKEN must be set to a random secret of at least ${MIN_API_TOKEN_LENGTH} characters. Generate one with: openssl rand -hex 24`,
    );
  }
  return token;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const email =
    env.SMTP_HOST && env.EMAIL_FROM
      ? {
          host: env.SMTP_HOST,
          port: Number(env.SMTP_PORT || 587),
          secure: env.SMTP_SECURE === 'true',
          user: env.SMTP_USER ?? '',
          pass: env.SMTP_PASS ?? '',
          from: env.EMAIL_FROM,
          defaultTo: env.EMAIL_TO || undefined,
        }
      : undefined;

  const telegram = env.TELEGRAM_BOT_TOKEN
    ? {
        botToken: env.TELEGRAM_BOT_TOKEN,
        defaultChatId: env.TELEGRAM_CHAT_ID || undefined,
      }
    : undefined;

  return {
    port: Number(env.PORT || 3456),
    apiToken: requireApiToken(env.API_TOKEN),
    dbPath: env.DB_PATH || './data/rekindle.db',
    digestCron: env.DIGEST_CRON || '0 8 * * *',
    digestCount: Math.max(1, Number(env.DIGEST_COUNT || 3)),
    digestFrequency: isDigestFrequency(env.DIGEST_FREQUENCY) ? env.DIGEST_FREQUENCY : 'daily',
    timezone: env.TZ,
    email,
    telegram,
  };
}
