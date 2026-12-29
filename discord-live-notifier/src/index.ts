import { Client, Events, GatewayIntentBits, type VoiceState } from "discord.js";
import { ConfigError, loadConfig } from "./config.js";
import {
  LiveNotifier,
  postLiveAnnouncement,
  type VoiceStateLike,
} from "./notifier.js";

function toVoiceStateLike(state: VoiceState): VoiceStateLike {
  return {
    guildId: state.guild?.id ?? "",
    channelId: state.channelId,
    userId: state.id,
    isBot: state.member?.user.bot ?? false,
  };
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

  console.log(
    `[startup] watching guild ${config.guildId}, channel ${config.voiceChannelId}, ` +
      `${config.hostUserIds.size} host(s), cooldown ${config.cooldownMinutes} minute(s)`,
  );

  const notifier = new LiveNotifier({
    guildId: config.guildId,
    voiceChannelId: config.voiceChannelId,
    hostUserIds: config.hostUserIds,
    cooldownMs: config.cooldownMs,
  });

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMembers,
    ],
  });

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`[startup] logged in as ${readyClient.user.tag}`);
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    try {
      const decision = notifier.handleVoiceStateUpdate(
        toVoiceStateLike(oldState),
        toVoiceStateLike(newState),
      );
      if (decision.action !== "post") {
        return;
      }
      void postLiveAnnouncement(config.announcementWebhookUrl)
        .then((result) => {
          console.log(
            `[webhook] posted live announcement for host ${decision.userId} (status ${result.status})`,
          );
        })
        .catch((error: unknown) => {
          console.error(
            `[webhook] failed to post live announcement for host ${decision.userId}:`,
            error,
          );
        });
    } catch (error) {
      console.error("[voice] failed to handle voice state update:", error);
    }
  });

  client.on(Events.Error, (error) => {
    console.error("[discord] client error:", error);
  });

  const shutdown = (signal: string) => {
    console.log(`[shutdown] received ${signal}, closing Discord client`);
    void client.destroy().finally(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  await client.login(config.discordBotToken);
}

main().catch((error) => {
  console.error("[fatal] bot failed to start:", error);
  process.exit(1);
});
