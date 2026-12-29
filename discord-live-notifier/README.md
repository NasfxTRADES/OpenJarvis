# discord-live-notifier

Posts Roman's "NASFX is live" promo when a host joins the live trading voice channel in the Discord server "The Domain / NASFX". It replaces the timed 6:20 and 6:25 AM posts.

The bot watches voice state updates. When a host user ID joins the configured voice channel, it posts this exact message to a Discord webhook with the username **ATLAS**:

```
@everyone
🔴 NASFX IS LIVE
🇺🇸 NEW YORK SESSION
Live analysis & trade execution.
⬇️ JOIN HERE
https://discord.gg/K66fZxwfz
```

## Behavior

- Watches gateway voice state updates for `GUILD_ID` and `VOICE_CHANNEL_ID`.
- Posts only when a user in `HOST_USER_IDS` enters the live channel.
- Ignores bots and other members.
- Ignores channel switches, mutes and deafens (the user does not enter the live channel).
- Applies a per-host cooldown (`COOLDOWN_MINUTES`, default `10`). If a host leaves and rejoins inside the cooldown, it does not post again, so a reconnect does not spam the channel.
- Logs every trigger (`[trigger] ... posting live announcement`) and every skip (`[skip:<reason>] ...`).
- Fails loudly at startup if a required environment variable is missing.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Yes | Bot token from the Discord Developer Portal. |
| `GUILD_ID` | Yes | Server ID of The Domain / NASFX. |
| `VOICE_CHANNEL_ID` | Yes | ID of the live trading voice channel. |
| `HOST_USER_IDS` | Yes | Comma-separated Discord user IDs of the hosts who trigger the post. |
| `ANNOUNCEMENT_WEBHOOK_URL` | Yes | Discord webhook URL that receives the post. Must be https. |
| `COOLDOWN_MINUTES` | No | Cooldown per host in minutes. Default: `10`. |

## Setup

### 1. Create the bot in the Discord Developer Portal

1. Open <https://discord.com/developers/applications> and click **New Application**.
2. Name it (for example `ATLAS Live Notifier`) and create it.
3. Open **Bot**, then **Reset Token** and copy the token. This is `DISCORD_BOT_TOKEN`.
4. On the **Bot** page, enable **Server Members Intent** under Privileged Gateway Intents and save. The bot uses it to tell members and bots apart from voice state updates.

### 2. Invite the bot to the server

1. Open **OAuth2 → URL Generator**.
2. Select the scope **bot**.
3. Select the permission **View Channels**.
4. Open the generated URL and add the bot to The Domain / NASFX.
5. Make sure the bot's role can view the live voice channel.

### 3. Get the IDs

Turn on **Developer Mode** in Discord (**User Settings → Advanced → Developer Mode**).

- **Server ID (`GUILD_ID`)**: right-click the server icon → **Copy Server ID**.
- **Voice channel ID (`VOICE_CHANNEL_ID`)**: right-click the live voice channel → **Copy Channel ID**.
- **Host user IDs (`HOST_USER_IDS`)**: right-click each host's name → **Copy User ID**, then join them with commas, for example `111111111111111111,222222222222222222`.

### 4. Create the webhook

In the channel where the announcement should appear: **Edit Channel → Integrations → Webhooks → New Webhook**. Copy the webhook URL. This is `ANNOUNCEMENT_WEBHOOK_URL`. Make sure the webhook can mention `@everyone` in that channel.

### 5. Run locally (optional)

```bash
cp .env.example .env
# fill in .env
npm install
npm run dev
```

Load the `.env` file into your shell or paste the variables into the environment before starting. The bot refuses to start when a required variable is missing.

### 6. Deploy on Render as a Background Worker

This folder has a Render Blueprint at `discord-live-notifier/render.yaml` (Background Worker, Starter plan, 24/7). Render looks for a Blueprint at the repo root by default. If your Blueprint does not pick up the file in this folder, create the worker by hand:

1. In Render, click **New → Background Worker**.
2. Connect the GitHub repo and choose the branch.
3. Set **Root Directory** to `discord-live-notifier`.
4. Set **Build Command** to `npm ci && npm run build`.
5. Set **Start Command** to `npm start`.
6. Choose the **Starter** plan.
7. Add these environment variables:
   - `DISCORD_BOT_TOKEN` (required)
   - `GUILD_ID` (required)
   - `VOICE_CHANNEL_ID` (required)
   - `HOST_USER_IDS` (required, comma separated)
   - `ANNOUNCEMENT_WEBHOOK_URL` (required)
   - `COOLDOWN_MINUTES` (optional, default `10`)
8. Click **Create Background Worker**.
9. Check the logs for `[startup] logged in as ...`.

No secret is stored in this repo. All variables are marked `sync: false` in `render.yaml`, so you enter them in the Render dashboard.

## Tests

```bash
npm test
```

The tests cover: host joins → post, other member joins → no post, bot joins → no post, reconnect inside cooldown → no post, leave and return after cooldown → post, and the exact message and ATLAS webhook payload.
