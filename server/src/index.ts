import { loadConfig } from './config.js';
import { HighlightStore } from './db.js';
import { EmailNotifier } from './notifiers/email.js';
import { SmsNotifier } from './notifiers/sms.js';
import { TelegramNotifier } from './notifiers/telegram.js';
import type { Notifier } from './notifiers/types.js';
import { createAppServer } from './app.js';
import { startScheduler } from './scheduler.js';

const config = loadConfig();
const store = new HighlightStore(config.dbPath);

const notifiers: Notifier[] = [];
if (config.email) notifiers.push(new EmailNotifier(config.email));
if (config.telegram) notifiers.push(new TelegramNotifier(config.telegram));
if (config.sms) notifiers.push(new SmsNotifier(config.sms));

const server = createAppServer({ config, store, notifiers });
const task = startScheduler(config.digestCron, store, notifiers, config.digestCount, config.timezone);

server.listen(config.port, () => {
  const channels = notifiers.map((n) => n.name).join(', ') || 'none';
  console.log(`[rekindle] listening on :${config.port} (channels: ${channels}, cron: "${config.digestCron}")`);
});

function shutdown(): void {
  task.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
