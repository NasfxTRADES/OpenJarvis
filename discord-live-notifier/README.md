# discord-live-notifier

Posts Roman's "NASFX is live" promo when he enters the live trading voice channel in the Discord server "The Domain / NASFX". It replaces the timed 6:20 and 6:25 AM posts.

It runs for free on GitHub Actions. A scheduled workflow starts a job at 12:30 UTC every day and the job polls Discord for about 6 hours, then stops. No Render worker and no paid server are needed.

When the host enters the live channel, the job posts this exact message to a Discord webhook with the username **ATLAS**:

```
@everyone
🔴 NASFX IS LIVE
🇺🇸 NEW YORK SESSION
Live analysis & trade execution.
⬇️ JOIN HERE
https://discord.gg/K66fZxwfz
```

## How it works

- The workflow is `.github/workflows/live-notifier.yml` at the repo root.
- It runs on `cron: "30 12 * * *"` (12:30 UTC every day), with `workflow_dispatch` so it can be started by hand.
- The job polls `GET https://discord.com/api/v10/guilds/{guild}/voice-states/{user}` with the bot token every 20 seconds for the configured host IDs.
- Discord answers `404 Unknown Voice State` when the user is not in voice. The bot treats 404 as "not in a voice channel".
- The bot posts only when the host enters the live channel (`VOICE_CHANNEL_ID`). It ignores other channels.
- A per-host cooldown (`COOLDOWN_MINUTES`, default `10`) stops a second post when the host leaves and rejoins inside 10 minutes, so a reconnect does not spam the channel.
- Only the configured `HOST_USER_IDS` are polled, so other members and bots are ignored.
- The poll loop stops after `MAX_RUNTIME_MINUTES` (345 minutes in the workflow), below GitHub's 6-hour job limit. The job also has `timeout-minutes: 360` as a hard cap.
- Logs show `[trigger]`, `[skip:<reason>]`, `[leave]` and `[webhook]` lines.
- The bot fails loudly at startup if a required environment variable is missing.

## Settings

The workflow sets these plain values (not secrets) in `.github/workflows/live-notifier.yml`:

| Variable | Value |
| --- | --- |
| `GUILD_ID` | `1496548100142268557` |
| `VOICE_CHANNEL_ID` | `1520311207121391686` |
| `HOST_USER_IDS` | `1269855930418335805` |
| `COOLDOWN_MINUTES` | `10` |
| `POLL_INTERVAL_SECONDS` | `20` |
| `MAX_RUNTIME_MINUTES` | `345` |

These two values must be GitHub repo secrets. Never put them in the repo:

| Secret | Description |
| --- | --- |
| `DISCORD_BOT_TOKEN` | Bot token for DOMAIN GUARDIAN. |
| `ANNOUNCEMENT_WEBHOOK_URL` | Discord webhook URL that receives the post. Must be https. |

## Setup

### 1. Add the two repo secrets

In GitHub, open the `NasfxTRADES/OpenJarvis` repo:

1. Go to **Settings → Secrets and variables → Actions**.
2. Click **New repository secret**.
3. Add `DISCORD_BOT_TOKEN` with the bot token.
4. Add `ANNOUNCEMENT_WEBHOOK_URL` with the webhook URL.

The bot needs the **View Channels** permission in the guild. In the Discord Developer Portal, enable **Server Members Intent** if you want it; the poller does not need gateway intents.

### 2. Start it

- Automatic: the workflow runs every day at 12:30 UTC.
- Manual: open **Actions → Live Notifier → Run workflow**. The run polls for about 5 hours 45 minutes.

Make sure the webhook can mention `@everyone` in the announcement channel.

### 3. Run locally (optional)

```bash
cp .env.example .env
# fill in .env
npm install
npm run build
npm run poll
```

The poller refuses to start when a required variable is missing.

## Tests

```bash
npm test
```

The tests cover: 404 means not live, host in the live channel posts, host staying in the channel does not post again, other channels are ignored, reconnect inside the cooldown does not post, return after the cooldown posts, non-host users are ignored, and the exact message and ATLAS webhook payload.
