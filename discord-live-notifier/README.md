# discord-live-notifier

Posts Roman's "NASFX is live" promo when he enters the live trading voice channel in the Discord server "The Domain / NASFX". It replaces the timed 6:20 and 6:25 AM posts.

It runs for free on GitHub Actions. Two scheduled runs cover the NY session every day, from 12:30 UTC to about 23:00 UTC. Each job stays under GitHub's 6-hour limit and then stops. No Render worker and no paid server are needed.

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
- It runs on two crons: `30 12 * * *` (12:30-18:15 UTC, 345 minutes) and `15 18 * * *` (18:15-23:00 UTC, 285 minutes). Together they cover about 12:30 to 23:00 UTC daily.
- `workflow_dispatch` lets it be started by hand (345 minutes).
- A concurrency group `live-notifier` with `cancel-in-progress: true` makes a new run replace the old one, so two runs never poll at once.
- The job polls `GET https://discord.com/api/v10/guilds/{guild}/voice-states/{user}` with the bot token every 20 seconds for the configured host IDs.
- Discord answers `404 Unknown Voice State` when the user is not in voice. The bot treats 404 as "not in a voice channel".
- The bot posts only when the host enters the live channel (`VOICE_CHANNEL_ID`). It ignores other channels.
- A per-host cooldown (`COOLDOWN_MINUTES`, default `10`) stops a second post when the host leaves and rejoins inside 10 minutes, so a reconnect does not spam the channel.
- The state file (last post time and last seen channel per host) is saved with the GitHub Actions cache using `actions/cache/restore` and `actions/cache/save`. The cooldown and the "already in channel" check carry over between runs, so a manual re-run or the second scheduled run does not post again while the host is still in the channel. If the cache is missing, the bot behaves as before.
- Only the configured `HOST_USER_IDS` are polled, so other members and bots are ignored.
- The poll loop stops after `MAX_RUNTIME_MINUTES` (345 or 285 minutes depending on the scheduled run), below GitHub's 6-hour job limit. The job also has `timeout-minutes: 360` as a hard cap.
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
| `MAX_RUNTIME_MINUTES` | `345` for 12:30 UTC and manual runs, `285` for the 18:15 UTC run |
| `STATE_FILE` | `.state/live-notifier-state.json` (saved through the Actions cache) |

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

- Automatic: the workflow runs every day at 12:30 UTC and 18:15 UTC.
- Manual: open **Actions → Live Notifier → Run workflow**. The run polls for about 5 hours 45 minutes and replaces any run that is still active.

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

The tests cover: 404 means not live, host in the live channel posts, host staying in the channel does not post again, other channels are ignored, reconnect inside the cooldown does not post, return after the cooldown posts, non-host users are ignored, saved state keeps the cooldown and in-channel check across runs, missing state behaves as before, and the exact message and ATLAS webhook payload.
