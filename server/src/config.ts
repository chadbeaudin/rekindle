export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string;
}

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export interface SmsConfig {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
}

export interface AppConfig {
  port: number;
  apiToken: string;
  dbPath: string;
  digestCron: string;
  digestCount: number;
  timezone?: string;
  email?: EmailConfig;
  telegram?: TelegramConfig;
  sms?: SmsConfig;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const email =
    env.SMTP_HOST && env.EMAIL_FROM && env.EMAIL_TO
      ? {
          host: env.SMTP_HOST,
          port: Number(env.SMTP_PORT || 587),
          secure: env.SMTP_SECURE === 'true',
          user: env.SMTP_USER ?? '',
          pass: env.SMTP_PASS ?? '',
          from: env.EMAIL_FROM,
          to: env.EMAIL_TO,
        }
      : undefined;

  const telegram =
    env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
      ? {
          botToken: env.TELEGRAM_BOT_TOKEN,
          chatId: env.TELEGRAM_CHAT_ID,
        }
      : undefined;

  const sms =
    env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM && env.TWILIO_TO
      ? {
          accountSid: env.TWILIO_ACCOUNT_SID,
          authToken: env.TWILIO_AUTH_TOKEN,
          from: env.TWILIO_FROM,
          to: env.TWILIO_TO,
        }
      : undefined;

  return {
    port: Number(env.PORT || 3456),
    apiToken: env.API_TOKEN ?? '',
    dbPath: env.DB_PATH || './data/rekindle.db',
    digestCron: env.DIGEST_CRON || '0 8 * * *',
    digestCount: Math.max(1, Number(env.DIGEST_COUNT || 3)),
    timezone: env.TZ,
    email,
    telegram,
    sms,
  };
}
