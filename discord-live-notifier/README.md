# discord-live-notifier

Posts Roman's "NASFX is live" promo when he enters the live trading voice channel in the Discord server "The Domain / NASFX". It replaces the timed 6:20 and 6:25 AM posts.

The primary notifier is a **Cloudflare Worker** (free plan, no credit card) on `discord-live-notifier/cloudflare/`. It keeps a Discord gateway connection open. When Roman joins the stage channel, Discord sends a `VOICE_STATE_UPDATE` event and the Worker posts the promo within seconds. A cron every minute acts as a watchdog: it reconnects the gateway if needed and checks Roman's voice state through the REST API as a backup for missed events.

The old GitHub Actions poller is kept as a **manual fallback only** (`.github/workflows/live-notifier.yml`, started by hand). Its cron schedule is removed, so the two notifiers cannot double-post. GitHub's cron on free runners fires hours late or not at all, and GitHub Actions can be degraded, so it is not the main path.

When the host enters the live channel, the notifier posts this exact message to a Discord webhook with the username **ATLAS**:

```
@everyone
🔴 NASFX IS LIVE
🇺🇸 NEW YORK SESSION
Live analysis & trade execution.
⬇️ JOIN HERE
https://discord.gg/K66fZxwfz
```

## How the Cloudflare Worker works

- `cloudflare/src/gateway.ts` holds the Discord gateway logic: identify with only the `GUILDS` intent (no privileged intents), heartbeat, resume, and `VOICE_STATE_UPDATE` filtering by guild, host ID and live channel ID.
- `cloudflare/src/index.ts` holds the Worker and the Durable Object `Notifier`. The object owns one WebSocket to Discord, reconnects with backoff, and keeps state (last channel and last post time per host) in Durable Object storage. The state survives restarts, so a reconnect while Roman is still in the stage does not post again.
- The Worker cron `* * * * *` (every minute) calls `/check` on the Durable Object. `/check` reconnects the gateway if it is down and does a REST check of the host's voice state with `GET /guilds/{guild}/voice-states/{user}`. Discord answers `404 Unknown Voice State` when the user is not in voice. This catches a missed event within one minute.
- The 10-minute per-host cooldown (`COOLDOWN_MINUTES`) stops a second post when Roman leaves and rejoins quickly. If a webhook post fails after three tries, the post record is cleared and the next check retries.
- Only the configured `HOST_USER_IDS` are checked, so other members and bots are ignored. Other voice channels are ignored too.
- The Worker returns a status JSON on its URL (for example `https://nasfx-live-notifier.<your-subdomain>.workers.dev`): `gatewayConnected`, `gatewayReady`, `hosts`, `lastError` and the saved state. Open it in a browser to check that the bot is online.
- Limits: the free Cloudflare plan gives 100,000 Worker requests per day and Durable Object duration on SQLite-backed objects. One connection uses about 1,440 watchdog requests and about 11,000 GB-seconds per day, inside the free allowance. No card is needed.

## Setup (one time)

1. Create a free Cloudflare account at `https://dash.cloudflare.com/sign-up` (no card).
2. Open **My Profile → API Tokens → Create Token**, use the **Edit Cloudflare Workers** template, and copy the token.
3. Copy your **Account ID** from **Workers & Pages**.
4. In GitHub, open the `NasfxTRADES/OpenJarvis` repo and go to **Settings → Secrets and variables → Actions**. Add these repo secrets:
   - `CLOUDFLARE_API_TOKEN` — the token from step 2.
   - `CLOUDFLARE_ACCOUNT_ID` — the account ID from step 3.
   - `DISCORD_BOT_TOKEN` — bot token for DOMAIN GUARDIAN.
   - `ANNOUNCEMENT_WEBHOOK_URL` — the Discord webhook URL (must be https).
5. Go to **Actions → Deploy Live Notifier Worker → Run workflow**. The workflow deploys the Worker, sets the two Discord secrets on it, and prints the Worker URL (`https://nasfx-live-notifier.<your-subdomain>.workers.dev`). The cron trigger starts on its own.
6. Open the Worker URL. You should see `"ok": true`, `"gatewayConnected": true` and `"gatewayReady": true`. If a secret is missing, the page names it.

If GitHub Actions is down, deploy from a computer instead:

```bash
cd discord-live-notifier
npm ci
npx wrangler login
npx wrangler deploy --config cloudflare/wrangler.toml
npx wrangler secret put DISCORD_BOT_TOKEN --config cloudflare/wrangler.toml
npx wrangler secret put ANNOUNCEMENT_WEBHOOK_URL --config cloudflare/wrangler.toml
```

The bot needs **View Channels** in the guild. No privileged gateway intent is needed. Make sure the webhook can mention `@everyone` in the announcement channel.

## Settings

`cloudflare/wrangler.toml` sets these plain values (not secrets):

| Variable | Value |
| --- | --- |
| `GUILD_ID` | `1496548100142268557` |
| `VOICE_CHANNEL_ID` | `1520311207121391686` |
| `HOST_USER_IDS` | `1269855930418335805` |
| `COOLDOWN_MINUTES` | `10` |

Worker secrets: `DISCORD_BOT_TOKEN` and `ANNOUNCEMENT_WEBHOOK_URL`. Never put them in the repo.

## Manual fallback (GitHub Actions poller)

If the Worker is down, open **Actions → Live Notifier (manual fallback) → Run workflow**. It polls every 20 seconds from 12:00 to 23:15 UTC (or for 345 minutes, whichever comes first) and exits at once outside that session window. It uses the same message, host filter, cooldown and state logic. It has no schedule.

Run it locally (optional):

```bash
cp .env.example .env
# fill in .env
npm install
npm run build
npm run poll
```

## Tests

```bash
npm test
npm run typecheck:worker
```

The tests cover: 404 means not live, host in the live channel posts, host staying in the channel does not post again, other channels are ignored, reconnect inside the cooldown does not post, return after the cooldown posts, non-host users are ignored, saved state keeps the cooldown and in-channel check across runs, missing state behaves as before, failed webhook posts retry on the next check, the session window UTC math, the exact message and ATLAS webhook payload, the gateway identify/resume/heartbeat/reconnect flow, and `VOICE_STATE_UPDATE` handling.
