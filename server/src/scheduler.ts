import cron, { type ScheduledTask } from 'node-cron';
import type { AppConfig } from './config.js';
import type { DigestFrequency, HighlightStore, UserRecord } from './db.js';
import { buildNotifiersForUser, runDigest } from './digest.js';
import type { Notifier } from './notifiers/types.js';

const HOUR_MS = 60 * 60 * 1000;

export function shouldSendScheduledDigest(
  frequency: DigestFrequency,
  lastDigestAt: string | null,
  now: Date = new Date(),
): boolean {
  if (frequency === 'paused') return false;
  if (!lastDigestAt) return true;

  const elapsedMs = now.getTime() - new Date(lastDigestAt).getTime();
  if (frequency === 'daily') return elapsedMs >= 20 * HOUR_MS;
  if (frequency === 'every_3_days') return elapsedMs >= 68 * HOUR_MS;
  if (frequency === 'weekly') return elapsedMs >= 164 * HOUR_MS;
  return true;
}

export function startScheduler(
  config: AppConfig,
  store: HighlightStore,
  notifierFactory: (user: UserRecord) => Notifier[] = (u) => buildNotifiersForUser(config, u),
): ScheduledTask {
  return cron.schedule(
    config.digestCron,
    async () => {
      for (const user of store.listAllUsers()) {
        if (!shouldSendScheduledDigest(user.digestFrequency, user.lastDigestAt)) {
          continue;
        }
        try {
          const notifiers = notifierFactory(user);
          if (notifiers.length === 0) continue;
          const result = await runDigest(store, user.id, notifiers, user.digestCount);
          if (result.highlightsSent > 0) {
            store.setLastDigestAt(user.id);
          }
          console.log(`[rekindle] scheduled digest (${user.name}):`, JSON.stringify(result));
        } catch (err) {
          console.error(`[rekindle] scheduled digest failed (${user.name}):`, err);
        }
      }
    },
    config.timezone ? { timezone: config.timezone } : undefined,
  );
}
