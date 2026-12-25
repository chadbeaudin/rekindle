import { DEFAULT_API_TOKEN, DEFAULT_SERVER_URL } from './defaults';
import { syncKindleToRekindle, type ExtensionSettings, type SyncStatus } from './sync';

const ALARM_NAME = 'rekindle-periodic-sync';

const DEFAULT_SETTINGS: ExtensionSettings = {
  serverUrl: DEFAULT_SERVER_URL,
  apiToken: DEFAULT_API_TOKEN,
  intervalHours: 6,
};

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return {
    serverUrl: String(stored.serverUrl || DEFAULT_SETTINGS.serverUrl),
    apiToken: String(stored.apiToken || DEFAULT_SETTINGS.apiToken),
    intervalHours: Math.max(1, Number(stored.intervalHours || DEFAULT_SETTINGS.intervalHours)),
  };
}

async function setStatus(status: SyncStatus): Promise<void> {
  await chrome.storage.local.set({ syncStatus: status });
}

async function scheduleAlarm(): Promise<void> {
  const settings = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: settings.intervalHours * 60 });
}

async function runSync(): Promise<SyncStatus> {
  const settings = await getSettings();
  await setStatus({ state: 'syncing', message: 'Syncing Kindle notebook...' });
  try {
    const status = await syncKindleToRekindle(settings);
    await setStatus(status);
    return status;
  } catch (err) {
    const status: SyncStatus = {
      state: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    await setStatus(status);
    return status;
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void scheduleAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  void scheduleAlarm();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void runSync();
  }
});

chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
  if (message.type === 'SYNC_NOW') {
    void runSync().then(sendResponse);
    return true;
  }
  if (message.type === 'UPDATE_SCHEDULE') {
    void scheduleAlarm().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
