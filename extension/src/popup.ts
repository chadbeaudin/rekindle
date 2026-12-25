import type { SyncStatus } from './sync';

const serverUrlInput = document.getElementById('serverUrl') as HTMLInputElement;
const apiTokenInput = document.getElementById('apiToken') as HTMLInputElement;
const intervalInput = document.getElementById('intervalHours') as HTMLInputElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const syncBtn = document.getElementById('syncBtn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

function renderStatus(status?: SyncStatus): void {
  if (!status) {
    statusEl.textContent = 'Ready to sync.';
    statusEl.className = 'status';
    return;
  }
  const suffix =
    status.lastSyncAt && status.state === 'ok'
      ? ` (${new Date(status.lastSyncAt).toLocaleTimeString()})`
      : '';
  statusEl.textContent = status.message + suffix;
  statusEl.className = `status ${status.state}`;
}

async function init(): Promise<void> {
  const settings = await chrome.storage.sync.get({
    serverUrl: 'http://localhost:3456',
    apiToken: '',
    intervalHours: 6,
  });
  serverUrlInput.value = String(settings.serverUrl);
  apiTokenInput.value = String(settings.apiToken);
  intervalInput.value = String(settings.intervalHours);

  const local = await chrome.storage.local.get('syncStatus');
  renderStatus(local.syncStatus as SyncStatus | undefined);
}

saveBtn.addEventListener('click', async () => {
  await chrome.storage.sync.set({
    serverUrl: serverUrlInput.value.trim(),
    apiToken: apiTokenInput.value.trim(),
    intervalHours: Math.max(1, Number(intervalInput.value) || 6),
  });
  await chrome.runtime.sendMessage({ type: 'UPDATE_SCHEDULE' });
  renderStatus({ state: 'ok', message: 'Settings saved.' });
});

syncBtn.addEventListener('click', async () => {
  syncBtn.disabled = true;
  renderStatus({ state: 'syncing', message: 'Syncing Kindle notebook...' });
  const status = (await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })) as SyncStatus;
  renderStatus(status);
  syncBtn.disabled = false;
});

void init();
