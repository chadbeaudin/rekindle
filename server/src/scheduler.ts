import cron, { type ScheduledTask } from 'node-cron';
import type { HighlightStore } from './db.js';
import { runDigest } from './digest.js';
import type { Notifier } from './notifiers/types.js';

export function startScheduler(
  cronExpression: string,
  store: HighlightStore,
  notifiers: Notifier[],
  count: number,
  timezone?: string,
): ScheduledTask {
  return cron.schedule(
    cronExpression,
    async () => {
      try {
        const result = await runDigest(store, notifiers, store.getDigestCount(count));
        console.log('[rekindle] scheduled digest:', JSON.stringify(result));
      } catch (err) {
        console.error('[rekindle] scheduled digest failed:', err);
      }
    },
    timezone ? { timezone } : undefined,
  );
}
