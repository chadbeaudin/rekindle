<p align="center">
  <img src="assets/logo.png" alt="Rekindle" width="120" />
</p>

<h1 align="center">Rekindle</h1>

<p align="center">
  Self-hosted Kindle highlights sync and daily digest over Telegram, Email, or SMS.
</p>

Rekindle replaces paid highlight-review services with a lightweight Node.js/SQLite container and a Manifest V3 Chrome extension:

- **No USB cable or manual exports:** the Chrome extension rides your existing Chrome session on `read.amazon.com/notebook` (read-only `GET` requests) and periodically syncs your library to your server.
- **No repeats until you cycle through your library:** daily digests pick randomly from your least-recently-sent highlights.
- **Flexible delivery:** enable any combination of **Telegram**, **Email (SMTP)**, and **SMS (Twilio)**.
- **Built-in web UI:** search highlights, filter by book, adjust your daily highlight count, and trigger a digest on demand.

## 1. Deploy the Server

### Option A: Docker (Recommended)

```bash
docker run -d \
  --name rekindle \
  --restart unless-stopped \
  -p 3456:3456 \
  -v /path/to/rekindle-data:/data \
  -e API_TOKEN="replace-with-a-random-secret" \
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
| `API_TOKEN` | Recommended | *(empty)* | Bearer token required for all `/api/*` requests and the web UI. |
| `PORT` | No | `3456` | HTTP port. |
| `DB_PATH` | No | `./data/rekindle.db` | SQLite database path (`/data/rekindle.db` in Docker). |
| `DIGEST_CRON` | No | `0 8 * * *` | Cron expression for daily digests. |
| `DIGEST_COUNT` | No | `3` | Default highlights per digest (can also be changed in the web UI). |
| `TZ` | No | System TZ | Timezone for `DIGEST_CRON` (e.g. `America/Denver`). |

Enable one or more delivery channels:

- **Telegram:** Message `@BotFather` -> `/newbot` to get `TELEGRAM_BOT_TOKEN`. Open your new bot in Telegram and send it any message, then fetch `https://api.telegram.org/bot<TOKEN>/getUpdates` to copy your numeric `chat.id` into `TELEGRAM_CHAT_ID`.
- **Email (SMTP):** Set `SMTP_HOST`, `SMTP_PORT` (`587`), `SMTP_SECURE` (`false` for STARTTLS, `true` for 465), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, and `EMAIL_TO`.
- **SMS (Twilio):** Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, and `TWILIO_TO` (E.164 format, e.g. `+15551234567`).

## 3. Install the Chrome Extension

Requires Node.js 22+ to bundle the extension:

```bash
git clone https://github.com/chadbeaudin/rekindle.git
cd rekindle
npm ci
npm run build:extension
```

*(Optional: if a `.env` file is present with `API_TOKEN` and `REKINDLE_SERVER_URL`, `npm run build:extension` bakes them into the gitignored `extension/dist/` bundle as default values.)*

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Make sure you are signed into `https://read.amazon.com/notebook` in Chrome.
4. Click the **Rekindle** toolbar icon, enter your **Server URL** (e.g. `http://localhost:3456` or `https://rekindle.yourdomain.com`) and **API Token**, click **Save**, then **Sync Now**.

The extension will automatically re-sync in the background on the interval you configure (default: every 6 hours) whenever Chrome is open and signed into Amazon.

## 4. Exposing Over HTTPS (Optional)

If you host Rekindle on a home server or NAS, put it behind a reverse proxy or Cloudflare Tunnel pointing to `http://<host>:3456`. Do not place an interactive login gate (such as Cloudflare Access email OTP) in front of `/api/sync`, since the Chrome extension authenticates via `Authorization: Bearer <API_TOKEN>`.

## Security

- The Chrome extension's `host_permissions` is scoped strictly to `https://read.amazon.com/*` and performs read-only `GET` requests.
- All `/api/*` endpoints verify `API_TOKEN` using constant-time comparison (`timingSafeEqual`).
- `.env`, `data/`, and `extension/dist/` are gitignored so credentials are never committed.

## Development

```bash
npm run typecheck
npm run build
npm test
```
