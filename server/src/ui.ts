export function renderUiHtml(requiresAuth: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Rekindle</title>
  <style>
    :root { --bg: #0f141e; --card: #1a1f2c; --border: #2a3245; --text: #f1f5f9; --muted: #94a3b8; --accent: #f59e0b; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    header { max-width: 860px; margin: 0 auto; padding: 24px 16px 12px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    h1 { margin: 0; font-size: 22px; color: var(--accent); letter-spacing: -0.02em; }
    .stats { font-size: 13px; color: var(--muted); }
    main { max-width: 860px; margin: 0 auto; padding: 0 16px 48px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
    input, select, button { background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; font-size: 14px; }
    input { flex: 1; min-width: 200px; }
    button { cursor: pointer; font-weight: 600; }
    button.primary { background: var(--accent); color: #111827; border-color: var(--accent); }
    .card { background: var(--card); border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; padding: 16px 18px; margin-bottom: 12px; }
    .quote { margin: 0; font-size: 16px; line-height: 1.55; white-space: pre-wrap; }
    .note { margin: 8px 0 0; font-size: 13px; color: var(--muted); font-style: italic; }
    .meta { margin: 10px 0 0; font-size: 13px; color: var(--muted); }
    .meta strong { color: var(--text); }
    .status { font-size: 13px; color: var(--accent); margin-bottom: 12px; min-height: 18px; }
    .empty { text-align: center; color: var(--muted); padding: 48px 16px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Rekindle</h1>
      <div class="stats" id="stats">Loading...</div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <label style="font-size:13px;color:var(--muted);display:flex;align-items:center;gap:6px;">
        Daily
        <input id="digestCount" type="number" min="1" max="50" value="3" style="width:64px;min-width:64px;flex:0;padding:8px 10px;" />
      </label>
      ${requiresAuth ? '<button id="tokenBtn">API Token</button>' : ''}
      <button class="primary" id="digestBtn">Send Digest Now</button>
    </div>
  </header>
  <main>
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
          const entered = prompt('Enter Rekindle API_TOKEN:');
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
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
    let timer;
    document.getElementById('search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 200); });
    document.getElementById('bookFilter').addEventListener('change', load);
    const tokenBtn = document.getElementById('tokenBtn');
    if (tokenBtn) {
      tokenBtn.addEventListener('click', () => {
        const entered = prompt('Enter Rekindle API_TOKEN:', getToken());
        if (entered !== null) { localStorage.setItem('rekindle_token', entered.trim()); init(); }
      });
    }
    document.getElementById('digestBtn').addEventListener('click', async () => {
      const st = document.getElementById('status');
      st.textContent = 'Sending digest...';
      try {
        const res = await api('/api/digest/send', { method: 'POST' });
        st.textContent = res.results.length
          ? 'Sent ' + res.highlightsSent + ' highlights: ' + res.results.map((r) => r.channel + (r.ok ? ' ok' : ' failed (' + r.error + ')')).join(', ')
          : 'No notification channels configured.';
      } catch (e) {
        st.textContent = 'Failed: ' + e.message;
      }
    });
    async function loadSettings() {
      const s = await api('/api/settings');
      document.getElementById('digestCount').value = s.digestCount;
    }
    document.getElementById('digestCount').addEventListener('change', async (e) => {
      const val = Number(e.target.value);
      if (!val || val < 1 || val > 50) return;
      const st = document.getElementById('status');
      try {
        const saved = await api('/api/settings', { method: 'POST', body: JSON.stringify({ digestCount: val }) });
        e.target.value = saved.digestCount;
        st.textContent = 'Daily digest count set to ' + saved.digestCount + '.';
      } catch (err) {
        st.textContent = 'Failed to save setting: ' + err.message;
      }
    });
    async function init() {
      try { await Promise.all([loadSettings(), loadBooks(), load()]); }
      catch (e) { document.getElementById('status').textContent = 'Error: ' + e.message; }
    }
    init();
  </script>
</body>
</html>`;
}
