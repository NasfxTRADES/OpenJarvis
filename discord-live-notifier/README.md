# discord-live-notifier

Posts Roman's "NASFX is live" promo when he enters the live trading voice channel in the Discord server "The Domain / NASFX". It replaces the timed 6:20 and 6:25 AM posts.

It runs for free on GitHub Actions. A scheduled run every 10 minutes starts a poller during the NY session, and the poller covers from 12:00 UTC to 23:15 UTC. Each job stays under GitHub's 6-hour limit and then stops. No Render worker and no paid server are needed.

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
- The cron `5,15,25,35,45,55 12-23 * * *` starts a run every 10 minutes from 12:05 to 23:55 UTC. GitHub's scheduler can fire a cron hours late or not at all, so many tries are used instead of two fixed times.
- A run works from the UTC clock, not from its scheduled time. A run that starts outside the session window (12:00-23:15 UTC) exits at once. A run that starts late inside the window still polls until the session ends.
- The concurrency group `live-notifier` with `cancel-in-progress: false` lets only one poller run at a time. A new run waits in the queue and never cancels the run that is already polling. GitHub drops older waiting runs, which is harmless.
- If a poller reaches the 345-minute cap before the session ends, the waiting run starts and polls to the session end, so the relay has no gap.
- `workflow_dispatch` lets it be started by hand. If a run is already polling, the manual run waits until that run ends. To start at once, cancel the active run first; the waiting run then starts.
- The job polls `GET https://discord.com/api/v10/guilds/{guild}/voice-states/{user}` with the bot token every 20 seconds for the configured host IDs.
- Discord answers `404 Unknown Voice State` when the user is not in voice. The bot treats 404 as "not in a voice channel".
- The bot posts only when the host enters the live channel (`VOICE_CHANNEL_ID`). It ignores other channels.
- A per-host cooldown (`COOLDOWN_MINUTES`, default `10`) stops a second post when the host leaves and rejoins inside 10 minutes, so a reconnect does not spam the channel.
- The state file (last post time and last seen channel per host) is saved with the GitHub Actions cache using `actions/cache/restore` and `actions/cache/save`. The cooldown and the "already in channel" check carry over between runs, so a relay run or a manual re-run does not post again while the host is still in the channel. If the cache is missing, the bot behaves as before.
- Only the configured `HOST_USER_IDS` are polled, so other members and bots are ignored.
- The poll loop stops at the session end (23:15 UTC), at `MAX_RUNTIME_MINUTES` (345), or at GitHub's 6-hour job limit (`timeout-minutes: 360` as a hard cap), whichever comes first. It checks the host's voice state every 20 seconds until then.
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
| `SESSION_START_UTC` | `12:00` (runs before this time exit at once) |
| `SESSION_END_UTC` | `23:15` (runs stop polling at this time) |
| `MAX_RUNTIME_MINUTES` | `345` (safety cap below GitHub's 6-hour limit) |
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

- Automatic: the workflow tries every 10 minutes from 12:05 to 23:55 UTC. The first run that starts inside the session covers the session.
- Manual: open **Actions → Live Notifier → Run workflow**. If no run is polling, it starts at once and polls to the session end or 345 minutes, whichever is first.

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

The tests cover: 404 means not live, host in the live channel posts, host staying in the channel does not post again, other channels are ignored, reconnect inside the cooldown does not post, return after the cooldown posts, non-host users are ignored, saved state keeps the cooldown and in-channel check across runs, missing state behaves as before, the session window UTC math, and the exact message and ATLAS webhook payload.
