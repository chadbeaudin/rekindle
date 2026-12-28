import { DEFAULT_SERVER_URL } from './defaults';
import type { SyncStatus } from './sync';
import { validateServerUrl } from './url';

interface MeResponse {
  user: {
    id: string;
    username: string;
    name: string;
    isAdmin: boolean;
    digestCount: number;
    digestFrequency: string;
    emailEnabled: boolean;
    emailTo: string | null;
    emailVerified: boolean;
    telegramEnabled: boolean;
    telegramConnected: boolean;
    lastSyncAt: string | null;
  };
  capabilities: {
    emailAvailable: boolean;
    telegramAvailable: boolean;
    telegramBotUsername: string | null;
  };
}

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const sections = {
  step1: el<HTMLElement>('step1'),
  step2: el<HTMLElement>('step2'),
  step3: el<HTMLElement>('step3'),
  dashboard: el<HTMLElement>('dashboard'),
};

const stepBadge = el<HTMLSpanElement>('stepBadge');
const openWizardBtn = el<HTMLButtonElement>('openWizardBtn');
const statusEl = el<HTMLDivElement>('status');

const serverUrlInput = el<HTMLInputElement>('serverUrl');
const apiTokenInput = el<HTMLInputElement>('apiToken');
const tgCard = el<HTMLDivElement>('tgCard');
const tgEnabled = el<HTMLInputElement>('tgEnabled');
const tgPill = el<HTMLSpanElement>('tgPill');
const emailCard = el<HTMLDivElement>('emailCard');
const emailEnabled = el<HTMLInputElement>('emailEnabled');
const emailTo = el<HTMLInputElement>('emailTo');
const emailCodeBox = el<HTMLDivElement>('emailCodeBox');
const emailCode = el<HTMLInputElement>('emailCode');
const digestCount = el<HTMLInputElement>('digestCount');
const digestFrequency = el<HTMLSelectElement>('digestFrequency');
const intervalSelect = el<HTMLSelectElement>('intervalHours');

const ALLOWED_INTERVALS = [1, 6, 24, 168];
const FREQ_LABELS: Record<string, string> = {
  daily: 'Every day',
  every_3_days: 'Every 3 days',
  weekly: 'Every week',
  paused: 'Paused',
};

let currentMe: MeResponse | null = null;

function closestInterval(hours: number): number {
  return ALLOWED_INTERVALS.reduce((best, cur) =>
    Math.abs(cur - hours) < Math.abs(best - hours) ? cur : best,
  );
}

function setStatus(message: string, state: 'idle' | 'ok' | 'error' | 'logged_out' | 'syncing' = 'idle'): void {
  statusEl.textContent = message;
  statusEl.className = state === 'idle' ? 'status' : `status ${state}`;
}

function showView(view: keyof typeof sections): void {
  for (const [key, node] of Object.entries(sections)) {
    node.classList.toggle('hidden', key !== view);
  }
  const isWizard = view !== 'dashboard';
  stepBadge.classList.toggle('hidden', !isWizard);
  openWizardBtn.classList.toggle('hidden', isWizard);
  if (view === 'step1') stepBadge.textContent = 'Step 1 of 3';
  if (view === 'step2') stepBadge.textContent = 'Step 2 of 3';
  if (view === 'step3') stepBadge.textContent = 'Step 3 of 3';
}

async function saveLocalSettings(extra: Record<string, unknown> = {}): Promise<void> {
  await chrome.storage.local.set({
    serverUrl: serverUrlInput.value.trim(),
    apiToken: apiTokenInput.value.trim(),
    intervalHours: Math.max(1, Number(intervalSelect.value) || 6),
    ...extra,
  });
}

async function serverApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const validated = validateServerUrl(serverUrlInput.value);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const token = apiTokenInput.value.trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${validated.url}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Server returned ${res.status}`);
  }
  return (await res.json()) as T;
}

function needsEmailCode(me: MeResponse | null): boolean {
  return Boolean(me?.user.emailTo && !me.user.emailVerified);
}

function populateFromMe(me: MeResponse): void {
  currentMe = me;
  const u = me.user;
  tgCard.classList.toggle('hidden', !me.capabilities.telegramAvailable);
  emailCard.classList.toggle('hidden', !me.capabilities.emailAvailable);

  tgEnabled.checked = u.telegramEnabled;
  tgPill.textContent = u.telegramConnected ? 'Connected' : 'Not connected';
  tgPill.className = u.telegramConnected ? 'pill ok' : 'pill';

  emailEnabled.checked = u.emailEnabled;
  emailTo.value = u.emailTo ?? '';
  emailCodeBox.classList.toggle('hidden', !needsEmailCode(me));
  digestCount.value = String(u.digestCount);
  digestFrequency.value = u.digestFrequency || 'daily';

  el<HTMLSpanElement>('dashUser').textContent = `Hi, @${u.username}`;
  el<HTMLSpanElement>('dashSchedule').textContent =
    u.digestFrequency === 'paused'
      ? 'Paused'
      : `${u.digestCount} · ${FREQ_LABELS[u.digestFrequency] ?? u.digestFrequency}`;

  const channels = [
    u.telegramEnabled && u.telegramConnected ? 'Telegram' : null,
    u.emailEnabled && u.emailVerified ? `Email (${u.emailTo})` : null,
  ].filter(Boolean);
  const delivering = channels.length
    ? `Delivering via: ${channels.join(' + ')}`
    : 'No delivery channel enabled yet — open Setup Guide to connect Telegram or Email.';
  el<HTMLDivElement>('dashChannels').textContent =
    u.emailEnabled && needsEmailCode(me)
      ? `${delivering} Your email still needs confirming — open Delivery & Schedule and enter the code we sent you.`
      : delivering;
}

async function runSyncFromPopup(btn: HTMLButtonElement, finishWizard = false): Promise<void> {
  btn.disabled = true;
  await saveLocalSettings();
  setStatus('Syncing your Kindle highlights...', 'syncing');
  const status = (await chrome.runtime.sendMessage({ type: 'SYNC_NOW' })) as SyncStatus;
  setStatus(status.message, status.state);
  btn.disabled = false;

  if (finishWizard && status.state === 'ok') {
    await saveLocalSettings({ setupComplete: true });
    if (currentMe) populateFromMe(currentMe);
    showView('dashboard');
  }
}

for (const input of [serverUrlInput, apiTokenInput]) {
  input.addEventListener('input', () => {
    void saveLocalSettings();
  });
}

el<HTMLButtonElement>('connectBtn').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('connectBtn');
  if (!serverUrlInput.value.trim()) {
    setStatus('Enter your Rekindle Web Address first.', 'error');
    return;
  }
  btn.disabled = true;
  setStatus('Connecting...', 'syncing');
  try {
    await saveLocalSettings();
    const me = await serverApi<MeResponse>('/api/me');
    populateFromMe(me);
    setStatus(`Connected as @${me.user.username}.`, 'ok');
    showView('step2');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Could not connect.', 'error');
  } finally {
    btn.disabled = false;
  }
});

el<HTMLButtonElement>('openTgBtn').addEventListener('click', async () => {
  try {
    const info = await serverApi<{ url: string }>('/api/telegram/link-url', { method: 'POST' });
    chrome.tabs.create({ url: info.url });
    setStatus('Tap Start in Telegram, then come back and click Verify Connection.', 'idle');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Could not open Telegram link.', 'error');
  }
});

el<HTMLButtonElement>('verifyTgBtn').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('verifyTgBtn');
  btn.disabled = true;
  try {
    const res = await serverApi<{ connected: boolean }>('/api/telegram/verify', { method: 'POST' });
    if (res.connected) {
      tgEnabled.checked = true;
      tgPill.textContent = 'Connected';
      tgPill.className = 'pill ok';
      setStatus('Telegram connected!', 'ok');
    } else {
      setStatus('Not linked yet — make sure you tapped Start in Telegram, then try again.', 'error');
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Verification failed.', 'error');
  } finally {
    btn.disabled = false;
  }
});

async function persistDeliverySettings(): Promise<void> {
  const saved = await serverApi<{ emailCodeFailed: boolean }>('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      telegramEnabled: tgEnabled.checked,
      emailEnabled: emailEnabled.checked,
      emailTo: emailTo.value.trim(),
      digestCount: Math.max(1, Number(digestCount.value) || 3),
      digestFrequency: digestFrequency.value,
    }),
  });
  await refreshMe();
  if (saved.emailCodeFailed) {
    throw new Error('Could not send the confirmation email. Click Send New Code to try again.');
  }
}

async function refreshMe(): Promise<void> {
  populateFromMe(await serverApi<MeResponse>('/api/me'));
}

const EMAIL_CODE_PROMPT = 'Check your inbox and enter the 6-digit code to confirm your email.';

for (const control of [tgEnabled, emailEnabled, emailTo, digestCount, digestFrequency]) {
  control.addEventListener('change', async () => {
    try {
      await persistDeliverySettings();
      if (control === emailTo && needsEmailCode(currentMe)) {
        setStatus(EMAIL_CODE_PROMPT);
      } else {
        setStatus('Preferences saved.', 'ok');
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    }
  });
}

el<HTMLButtonElement>('verifyEmailBtn').addEventListener('click', async () => {
  try {
    await serverApi('/api/email/verify', { method: 'POST', body: JSON.stringify({ code: emailCode.value }) });
    emailCode.value = '';
    await refreshMe();
    setStatus('Email confirmed!', 'ok');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Could not confirm your email.', 'error');
  }
});

el<HTMLButtonElement>('resendEmailBtn').addEventListener('click', async () => {
  try {
    await serverApi('/api/email/resend', { method: 'POST' });
    setStatus('Sent a new code. Check your inbox.', 'ok');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Could not send a new code.', 'error');
  }
});

el<HTMLButtonElement>('saveStep2Btn').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('saveStep2Btn');
  btn.disabled = true;
  try {
    await persistDeliverySettings();
    if (emailEnabled.checked && needsEmailCode(currentMe)) {
      setStatus(EMAIL_CODE_PROMPT);
      return;
    }
    setStatus('Delivery preferences saved.', 'ok');
    showView('step3');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Could not save settings.', 'error');
  } finally {
    btn.disabled = false;
  }
});

el<HTMLButtonElement>('backTo1Btn').addEventListener('click', () => {
  setStatus('');
  showView('step1');
});

el<HTMLButtonElement>('backTo2Btn').addEventListener('click', () => {
  setStatus('');
  showView('step2');
});

el<HTMLButtonElement>('openAmazonBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://read.amazon.com/notebook' });
});

intervalSelect.addEventListener('change', async () => {
  await saveLocalSettings();
  await chrome.runtime.sendMessage({ type: 'UPDATE_SCHEDULE' });
});

el<HTMLButtonElement>('wizardSyncBtn').addEventListener('click', () => {
  void runSyncFromPopup(el<HTMLButtonElement>('wizardSyncBtn'), true);
});

el<HTMLButtonElement>('dashSyncBtn').addEventListener('click', () => {
  void runSyncFromPopup(el<HTMLButtonElement>('dashSyncBtn'), false);
});

el<HTMLButtonElement>('dashTestBtn').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('dashTestBtn');
  btn.disabled = true;
  setStatus('Sending test digest...', 'syncing');
  try {
    const res = await serverApi<{
      highlightsSent: number;
      results: Array<{ channel: string; ok: boolean; error?: string }>;
    }>('/api/digest/send', { method: 'POST' });
    if (!res.results.length) {
      setStatus('No delivery channels enabled. Open Setup Guide to connect Telegram or Email.', 'error');
    } else {
      const summary = res.results.map((r) => `${r.channel} ${r.ok ? 'ok' : `failed (${r.error})`}`).join(', ');
      setStatus(`Sent ${res.highlightsSent} highlights: ${summary}`, res.highlightsSent > 0 ? 'ok' : 'error');
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Failed to send test digest.', 'error');
  } finally {
    btn.disabled = false;
  }
});

el<HTMLButtonElement>('editDeliveryBtn').addEventListener('click', () => {
  setStatus('');
  showView('step2');
});

el<HTMLButtonElement>('openWebBtn').addEventListener('click', () => {
  const validated = validateServerUrl(serverUrlInput.value);
  if (validated.ok) chrome.tabs.create({ url: validated.url });
  else setStatus(validated.error, 'error');
});

openWizardBtn.addEventListener('click', () => {
  setStatus('');
  showView('step1');
});

async function init(): Promise<void> {
  const stored = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER_URL,
    apiToken: '',
    intervalHours: 6,
    setupComplete: false,
    syncStatus: undefined,
  });

  serverUrlInput.value = String(stored.serverUrl || DEFAULT_SERVER_URL);
  apiTokenInput.value = String(stored.apiToken);
  intervalSelect.value = String(closestInterval(Number(stored.intervalHours) || 6));

  if (stored.setupComplete && serverUrlInput.value && apiTokenInput.value) {
    try {
      const me = await serverApi<MeResponse>('/api/me');
      populateFromMe(me);
      showView('dashboard');
      const syncStatus = stored.syncStatus as SyncStatus | undefined;
      if (syncStatus) setStatus(syncStatus.message, syncStatus.state);
      return;
    } catch {
      // Fall back to step 1 if credentials/server changed
    }
  }

  showView('step1');
}

void init();
