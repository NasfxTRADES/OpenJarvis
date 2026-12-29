import { ConfigError, loadConfig } from "./config.js";
import { postLiveAnnouncement } from "./notifier.js";
import { LivePoller, fetchVoiceChannelId } from "./poller.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[startup] configuration error: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }

  const poller = new LivePoller({
    voiceChannelId: config.voiceChannelId,
    hostUserIds: config.hostUserIds,
    cooldownMs: config.cooldownMs,
  });

  const startedAt = Date.now();
  const stopAt = startedAt + config.maxRuntimeMs;
  console.log(
    `[startup] polling guild ${config.guildId}, channel ${config.voiceChannelId}, ` +
      `${config.hostUserIds.size} host(s) every ${config.pollIntervalSeconds}s ` +
      `for at most ${config.maxRuntimeMinutes} minute(s); cooldown ${config.cooldownMinutes} minute(s)`,
  );

  let pollCount = 0;
  while (Date.now() < stopAt) {
    pollCount += 1;
    for (const userId of config.hostUserIds) {
      try {
        const channelId = await fetchVoiceChannelId(
          config.guildId,
          userId,
          config.discordBotToken,
        );
        const decision = poller.handlePoll(userId, channelId, Date.now());
        if (decision.action === "post") {
          try {
            const result = await postLiveAnnouncement(
              config.announcementWebhookUrl,
            );
            console.log(
              `[webhook] posted live announcement for host ${decision.userId} (status ${result.status})`,
            );
          } catch (error) {
            console.error(
              `[webhook] failed to post live announcement for host ${decision.userId}:`,
              error,
            );
          }
        }
      } catch (error) {
        console.error(
          `[poll] failed to read voice state for user ${userId} on poll ${pollCount}:`,
          error,
        );
      }
      await sleep(0);
    }

    const remaining = stopAt - Date.now();
    if (remaining <= 0) {
      break;
    }
    await sleep(Math.min(config.pollIntervalMs, remaining));
  }

  console.log(`[poll] session finished after ${pollCount} poll(s)`);
}

main().catch((error) => {
  console.error("[fatal] poller failed:", error);
  process.exit(1);
});
