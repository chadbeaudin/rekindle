export function renderUiHtml(requiresAuth: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Rekindle</title>
  <style>
    :root { --bg: #0f141e; --card: #1a1f2c; --border: #2a3245; --text: #f1f5f9; --muted: #94a3b8; --accent: #f59e0b; --danger: #f87171; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    header { max-width: 860px; margin: 0 auto; padding: 24px 16px 12px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    h1 { margin: 0; font-size: 22px; color: var(--accent); letter-spacing: -0.02em; }
    .stats { font-size: 13px; color: var(--muted); }
    main { max-width: 860px; margin: 0 auto; padding: 0 16px 48px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    input, select, button { background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 9px 12px; font-size: 14px; }
    input[type="search"] { flex: 1; min-width: 200px; }
    button { cursor: pointer; font-weight: 600; }
    button.primary { background: var(--accent); color: #111827; border-color: var(--accent); }
    button.danger { color: var(--danger); border-color: #4c2329; }
    .card { background: var(--card); border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; padding: 16px 18px; margin-bottom: 12px; }
    .panel { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    .panel h2 { margin: 0 0 12px; font-size: 15px; color: var(--accent); }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
    .user-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 0; border-top: 1px solid var(--border); font-size: 13px; }
    .quote { margin: 0; font-size: 16px; line-height: 1.55; white-space: pre-wrap; }
    .note { margin: 8px 0 0; font-size: 13px; color: var(--muted); font-style: italic; }
    .meta { margin: 10px 0 0; font-size: 13px; color: var(--muted); }
    .meta strong { color: var(--text); }
    .status { font-size: 13px; color: var(--accent); margin-bottom: 12px; min-height: 18px; }
    .empty { text-align: center; color: var(--muted); padding: 48px 16px; }
    .hidden { display: none; }
    code { background: #0f141e; padding: 2px 6px; border-radius: 4px; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Rekindle <span id="userName" style="font-size:14px;color:var(--muted);font-weight:400;"></span></h1>
      <div class="stats" id="stats">Loading...</div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <label style="font-size:13px;color:var(--muted);display:flex;align-items:center;gap:6px;">
        Send
        <input id="digestCount" type="number" min="1" max="50" value="3" style="width:60px;padding:8px 10px;" />
      </label>
      <select id="digestFrequency" aria-label="Digest frequency" style="padding:8px 10px;">
        <option value="daily">Every day</option>
        <option value="every_3_days">Every 3 days</option>
        <option value="weekly">Every week</option>
        <option value="paused">Paused</option>
      </select>
      <button id="deliveryBtn">Delivery</button>
      <button id="usersBtn" class="hidden">Users</button>
      ${requiresAuth ? '<button id="tokenBtn">Switch User</button>' : ''}
      <button class="primary" id="digestBtn">Send Digest Now</button>
    </div>
  </header>
  <main>
    <div id="deliveryPanel" class="panel hidden">
      <h2>Delivery Channels</h2>
      <div id="emailRow" class="row">
        <label style="display:flex;align-items:center;gap:6px;"><input id="emailEnabled" type="checkbox" /> Email</label>
        <input id="emailTo" type="email" placeholder="you@example.com" style="flex:1;min-width:220px;" />
        <button id="saveEmailBtn">Save Email</button>
      </div>
      <div id="telegramRow" class="row">
        <label style="display:flex;align-items:center;gap:6px;"><input id="telegramEnabled" type="checkbox" /> Telegram</label>
        <span id="telegramState" style="font-size:13px;color:var(--muted);"></span>
        <button id="connectTgBtn">Connect Telegram</button>
        <button id="verifyTgBtn" class="hidden">I tapped Start — Verify</button>
      </div>
    </div>
    <div id="usersPanel" class="panel hidden">
      <h2>Users (Admin)</h2>
      <div class="row">
        <input id="newUsername" type="text" placeholder="Username (e.g. chad)" style="flex:1;min-width:160px;" />
        <button class="primary" id="addUserBtn">Create User</button>
      </div>
      <div id="usersList"></div>
    </div>
    <div class="controls">
      <input id="search" type="search" placeholder="Search highlights, notes, books, authors..." />
      <select id="bookFilter"><option value="">All books</option></select>
    </div>
    <div class="status" id="status"></div>
    <div id="list"></div>
  </main>
  <script>
    const requiresAuth = ${JSON.stringify(requiresAuth)};
    const getToken = () => localStorage.getItem('rekindle_token') || '';
    const headers = () => {
      const t = getToken();
      return t ? { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
    };
    let tokenPromptPromise = null;
    function requestToken(previousToken) {
      if (getToken() && getToken() !== previousToken) return Promise.resolve(getToken());
      if (!tokenPromptPromise) {
        tokenPromptPromise = Promise.resolve().then(() => {
          const entered = prompt('Enter your Rekindle Access Password:');
          if (entered && entered.trim()) {
            localStorage.setItem('rekindle_token', entered.trim());
            return entered.trim();
          }
          return '';
        }).finally(() => { tokenPromptPromise = null; });
      }
      return tokenPromptPromise;
    }
    async function api(path, opts = {}) {
      const usedToken = getToken();
      const res = await fetch(path, { ...opts, headers: { ...headers(), ...(opts.headers || {}) } });
      if (res.status === 401 && requiresAuth) {
        const nextToken = await requestToken(usedToken);
        if (nextToken && nextToken !== usedToken) {
          return api(path, opts);
        }
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || ('HTTP ' + res.status));
      }
      return res.json();
    }
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const setStatus = (msg) => { document.getElementById('status').textContent = msg; };

    let meData = null;

    async function loadMe() {
      meData = await api('/api/me');
      const u = meData.user;
      document.getElementById('userName').textContent = '· @' + u.username;
      document.getElementById('digestCount').value = u.digestCount;
      document.getElementById('digestFrequency').value = u.digestFrequency || 'daily';
      document.getElementById('emailEnabled').checked = u.emailEnabled;
      document.getElementById('emailTo').value = u.emailTo || '';
      document.getElementById('telegramEnabled').checked = u.telegramEnabled;
      document.getElementById('telegramState').textContent = u.telegramConnected ? 'Connected' : 'Not connected yet';
      document.getElementById('emailRow').classList.toggle('hidden', !meData.capabilities.emailAvailable);
      document.getElementById('telegramRow').classList.toggle('hidden', !meData.capabilities.telegramAvailable);
      document.getElementById('usersBtn').classList.toggle('hidden', !u.isAdmin);
      if (u.isAdmin) {
        document.getElementById('usersPanel').classList.remove('hidden');
        await loadUsers();
      }
    }

    async function load() {
      const q = document.getElementById('search').value.trim();
      const book = document.getElementById('bookFilter').value;
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (book) params.set('book', book);
      const [stats, highlights] = await Promise.all([api('/api/stats'), api('/api/highlights?' + params)]);
      document.getElementById('stats').textContent =
        stats.totalHighlights + ' highlights across ' + stats.totalBooks + ' books' +
        (stats.lastSyncAt ? ' · Last sync ' + new Date(stats.lastSyncAt).toLocaleString() : '');
      const list = document.getElementById('list');
      if (!highlights.length) {
        list.innerHTML = '<div class="empty">No highlights yet. Use the Rekindle Chrome extension to sync your Kindle notebook.</div>';
        return;
      }
      list.innerHTML = highlights.map((h) =>
        '<div class="card">' +
          '<p class="quote">' + esc(h.text) + '</p>' +
          (h.note ? '<p class="note">Note: ' + esc(h.note) + '</p>' : '') +
          '<p class="meta"><strong>' + esc(h.bookTitle) + '</strong> — ' + esc(h.bookAuthor) +
          (h.location ? ' · ' + esc(h.location) : '') + '</p>' +
        '</div>'
      ).join('');
    }

    async function loadBooks() {
      const books = await api('/api/books');
      const sel = document.getElementById('bookFilter');
      sel.innerHTML = '<option value="">All books (' + books.length + ')</option>' +
        books.map((b) => '<option value="' + esc(b.asin) + '">' + esc(b.title) + ' (' + b.highlightCount + ')</option>').join('');
    }

    async function loadUsers() {
      const users = await api('/api/admin/users');
      if (!users.length) {
        document.getElementById('usersList').innerHTML = '<div style="color:var(--muted);font-size:13px;">No users yet. Create a username above to generate an Access Password.</div>';
        return;
      }
      document.getElementById('usersList').innerHTML = users.map((u) => {
        const channels = [u.telegramEnabled && u.telegramConnected ? 'Telegram' : null, u.emailEnabled && u.emailTo ? 'Email' : null].filter(Boolean).join(', ') || 'None';
        return '<div class="user-row">' +
          '<div><strong>@' + esc(u.username) + '</strong>' +
            '<div style="color:var(--muted);">' + u.totalHighlights + ' highlights · ' + esc(channels) + ' · <code style="user-select:all;">' + esc(u.token) + '</code></div></div>' +
          '<div style="display:flex;gap:6px;">' +
            '<button data-copy-token="' + esc(u.token) + '" data-username="' + esc(u.username) + '">Copy Password</button>' +
            '<button class="danger" data-delete-id="' + esc(u.id) + '" data-username="' + esc(u.username) + '">Remove</button>' +
          '</div></div>';
      }).join('');
    }

    document.getElementById('usersList').addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.copyToken) {
        try {
          await navigator.clipboard.writeText(btn.dataset.copyToken);
          setStatus('Copied password for @' + btn.dataset.username + '.');
        } catch {
          setStatus('Clipboard blocked — click the code next to @' + btn.dataset.username + ' and press Cmd+C.');
        }
        return;
      }
      if (btn.dataset.deleteId) {
        if (!confirm('Remove @' + btn.dataset.username + ' and all their synced highlights?')) return;
        await api('/api/admin/users/' + encodeURIComponent(btn.dataset.deleteId), { method: 'DELETE' });
        setStatus('Removed @' + btn.dataset.username + '.');
        await loadUsers();
      }
    });

    const freqLabels = { daily: 'every day', every_3_days: 'every 3 days', weekly: 'every week', paused: 'paused' };
    async function saveDigestSettings() {
      const count = Number(document.getElementById('digestCount').value);
      const freq = document.getElementById('digestFrequency').value;
      if (!count || count < 1 || count > 50) return;
      try {
        const saved = await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ digestCount: count, digestFrequency: freq }),
        });
        setStatus(saved.digestFrequency === 'paused'
          ? 'Scheduled digests paused.'
          : 'Digest set to ' + saved.digestCount + ' highlights ' + (freqLabels[saved.digestFrequency] || saved.digestFrequency) + '.');
      } catch (err) {
        setStatus('Failed to save setting: ' + err.message);
      }
    }

    document.getElementById('digestCount').addEventListener('change', saveDigestSettings);
    document.getElementById('digestFrequency').addEventListener('change', saveDigestSettings);
    document.getElementById('deliveryBtn').addEventListener('click', () => {
      document.getElementById('deliveryPanel').classList.toggle('hidden');
    });
    document.getElementById('usersBtn').addEventListener('click', async () => {
      const panel = document.getElementById('usersPanel');
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) await loadUsers();
    });
    document.getElementById('addUserBtn').addEventListener('click', async () => {
      const input = document.getElementById('newUsername');
      const username = input.value.trim();
      if (!username) return;
      try {
        const created = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ username }) });
        input.value = '';
        setStatus('Created @' + created.username + '. Copy their Access Password below.');
        await loadUsers();
      } catch (err) { setStatus(err.message); }
    });
    document.getElementById('saveEmailBtn').addEventListener('click', async () => {
      try {
        await api('/api/settings', {
          method: 'POST',
          body: JSON.stringify({
            emailEnabled: document.getElementById('emailEnabled').checked,
            emailTo: document.getElementById('emailTo').value.trim(),
          }),
        });
        setStatus('Email settings saved.');
      } catch (err) { setStatus(err.message); }
    });
    document.getElementById('telegramEnabled').addEventListener('change', async (e) => {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ telegramEnabled: e.target.checked }) });
      setStatus('Telegram delivery ' + (e.target.checked ? 'enabled' : 'disabled') + '.');
    });
    document.getElementById('connectTgBtn').addEventListener('click', async () => {
      try {
        const info = await api('/api/telegram/link-url', { method: 'POST' });
        window.open(info.url, '_blank');
        document.getElementById('verifyTgBtn').classList.remove('hidden');
        setStatus('Tap Start in Telegram, then click "I tapped Start — Verify".');
      } catch (err) { setStatus(err.message); }
    });
    document.getElementById('verifyTgBtn').addEventListener('click', async () => {
      try {
        const res = await api('/api/telegram/verify', { method: 'POST' });
        if (res.connected) {
          document.getElementById('telegramState').textContent = 'Connected';
          document.getElementById('telegramEnabled').checked = true;
          document.getElementById('verifyTgBtn').classList.add('hidden');
          setStatus('Telegram connected!');
        } else {
          setStatus('Not linked yet — make sure you tapped Start in Telegram, then try again.');
        }
      } catch (err) { setStatus(err.message); }
    });

    let timer;
    document.getElementById('search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 200); });
    document.getElementById('bookFilter').addEventListener('change', load);
    const tokenBtn = document.getElementById('tokenBtn');
    if (tokenBtn) {
      tokenBtn.addEventListener('click', () => {
        const entered = prompt('Enter your Rekindle Access Password:', getToken());
        if (entered !== null) { localStorage.setItem('rekindle_token', entered.trim()); init(); }
      });
    }
    document.getElementById('digestBtn').addEventListener('click', async () => {
      setStatus('Sending digest...');
      try {
        const res = await api('/api/digest/send', { method: 'POST' });
        setStatus(res.results.length
          ? 'Sent ' + res.highlightsSent + ' highlights: ' + res.results.map((r) => r.channel + (r.ok ? ' ok' : ' failed (' + r.error + ')')).join(', ')
          : 'No delivery channels enabled. Click Delivery to connect Telegram or Email.');
      } catch (e) {
        setStatus('Failed: ' + e.message);
      }
    });
    async function init() {
      try { await Promise.all([loadMe(), loadBooks(), load()]); }
      catch (e) { setStatus('Error: ' + e.message); }
    }
    init();
  </script>
</body>
</html>`;
}
