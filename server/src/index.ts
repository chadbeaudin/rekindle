import { loadConfig } from './config.js';
import { HighlightStore } from './db.js';
import { createAppServer } from './app.js';
import { startScheduler } from './scheduler.js';
import { TelegramLinker } from './telegram-linker.js';

const config = loadConfig();
const store = new HighlightStore(config.dbPath);
store.ensureAdminUser({
  token: config.apiToken,
  defaultDigestCount: config.digestCount,
  defaultDigestFrequency: config.digestFrequency,
  defaultEmailTo: config.email?.defaultTo,
  defaultTelegramChatId: config.telegram?.defaultChatId,
});

const telegramLinker = config.telegram
  ? new TelegramLinker(config.telegram.botToken, store)
  : undefined;

const server = createAppServer({ config, store, telegramLinker });
const task = startScheduler(config, store);

server.listen(config.port, () => {
  const channels = [config.email ? 'email' : null, config.telegram ? 'telegram' : null]
    .filter(Boolean)
    .join(', ') || 'none';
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
