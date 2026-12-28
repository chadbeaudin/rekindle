<p align="center">
  <img src="assets/logo.png" alt="Rekindle" width="120" />
</p>

<h1 align="center">Rekindle</h1>

<p align="center">
  Self-hosted multi-user Kindle highlights sync and scheduled digests over Telegram and Email.
</p>

Rekindle replaces paid highlight-review services with a lightweight Node.js/SQLite container and a Manifest V3 Chrome extension:

- **No USB cable or manual exports:** the Chrome extension rides your existing Chrome session on `read.amazon.com/notebook` (read-only `GET` requests) and periodically syncs your library to your server.
- **Multi-user ready:** one server hosts isolated libraries and schedules for you and friends; generate an Access Password per user from the admin **Users** panel.
- **Built-in setup tutorial:** the Chrome extension walks each user through connecting their account, linking Telegram (one click) or Email, picking a schedule (`Every day`, `Every 3 days`, `Every week`, `Paused`), and syncing Kindle.
- **No repeats until you cycle through your library:** digests pick randomly from each user's least-recently-sent highlights.

## 1. Deploy the Server

### Option A: Docker (Recommended)

```bash
docker run -d \
  --name rekindle \
  --restart unless-stopped \
  -p 3456:3456 \
  -v /path/to/rekindle-data:/data \
  -e API_TOKEN="<output of: openssl rand -hex 24>" \
  -e TELEGRAM_BOT_TOKEN="123456:ABC..." \
  -e TELEGRAM_CHAT_ID="123456789" \
  -e DIGEST_CRON="0 8 * * *" \
  -e DIGEST_COUNT="3" \
  -e TZ="America/Denver" \
  bigtimber/rekindle:latest
```

Or with Docker Compose:

```bash
git clone https://github.com/chadbeaudin/rekindle.git
cd rekindle
cp .env.example .env
# Edit .env with your API_TOKEN and delivery channel(s)
docker compose up -d
```

### Option B: Unraid

Download the Unraid template onto your flash drive:

```bash
curl -fsSL https://raw.githubusercontent.com/chadbeaudin/rekindle/main/templates/rekindle.xml \
  -o /boot/config/plugins/dockerMan/templates-user/my-rekindle.xml
```

In the Unraid UI, go to **Docker -> Add Container -> Select a template -> Rekindle**, fill in `API_TOKEN` and your delivery channel settings, and start the container.

### Option C: Local (Node.js 22+)

```bash
git clone https://github.com/chadbeaudin/rekindle.git
cd rekindle
npm ci
npm run build
cp .env.example .env
# Edit .env, then start in the background (logs to data/rekindle.log):
./start.sh
```

## 2. Configure Environment Variables

Generate a strong `API_TOKEN` with `openssl rand -hex 24`.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `API_TOKEN` | **Yes** | *(none)* | Admin Access Password, at least 16 characters. The server will not start without it. |
| `PORT` | No | `3456` | HTTP port. |
| `DB_PATH` | No | `./data/rekindle.db` | SQLite database path (`/data/rekindle.db` in Docker). |
| `DIGEST_CRON` | No | `0 8 * * *` | Cron expression for daily digests. |
| `DIGEST_COUNT` | No | `3` | Default highlights per digest (can also be changed in the web UI). |
| `TZ` | No | System TZ | Timezone for `DIGEST_CRON` (e.g. `America/Denver`). |

Enable one or both shared delivery channels on the server (each user then picks Telegram, Email, or both in their Chrome extension):

- **Telegram:** Message `@BotFather` -> `/newbot` to get `TELEGRAM_BOT_TOKEN`. Users link their own Telegram in one click inside the Chrome extension tutorial (`Open Telegram Bot` -> tap **Start** -> `Verify Connection`).
- **Email (SMTP):** Set `SMTP_HOST`, `SMTP_PORT` (`587`), `SMTP_SECURE` (`false` for STARTTLS, `true` for 465; the SMTP server must support TLS), `SMTP_USER`, `SMTP_PASS`, and `EMAIL_FROM`. Users enter their own address in the extension or web UI, then confirm it with a 6-digit code before any digests are sent there.

## 3. Install the Chrome Extension

Requires Node.js 22+ to bundle the extension:

```bash
git clone https://github.com/chadbeaudin/rekindle.git
cd rekindle
npm ci
npm run build:extension
```

*(Optional: set `REKINDLE_SERVER_URL` in `.env` to prefill the web address in the bundle. Passwords are never included.)*

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Make sure you are signed into `https://read.amazon.com/notebook` in Chrome.
4. Click the **Rekindle** toolbar icon, enter your **Rekindle Web Address** (e.g. `http://localhost:3456` or `https://rekindle.yourdomain.com`) and **Access Password**, then follow the setup steps.

The extension will automatically re-sync in the background on the interval you configure (default: every 6 hours) whenever Chrome is open and signed into Amazon.

## 4. Exposing Over HTTPS (Optional)

If you host Rekindle on a home server or NAS, put it behind a reverse proxy or Cloudflare Tunnel pointing to `http://<host>:3456`. Do not place an interactive login gate (such as Cloudflare Access email OTP) in front of `/api/sync`, since the Chrome extension authenticates via `Authorization: Bearer <Access Password>`.

## Security

- The Chrome extension's `host_permissions` is scoped strictly to `https://read.amazon.com/*` and performs read-only `GET` requests.
- All `/api/*` endpoints require an Access Password. Only SHA-256 hashes are stored, so each password is shown once; admins can reset a lost one from the **Users** panel.
- Email addresses must be confirmed with a code before digests are delivered to them.
- The container drops root privileges before starting the server.
- Every build is blocked on high-severity vulnerabilities in npm packages and on fixable ones in the Docker image; both are rescanned weekly.
- `.env`, `data/`, and `extension/dist/` are gitignored so credentials are never committed.

## Development

```bash
npm run typecheck
npm run build
npm test
```
