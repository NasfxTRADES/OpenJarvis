export interface Config {
  discordBotToken: string;
  guildId: string;
  voiceChannelId: string;
  hostUserIds: Set<string>;
  announcementWebhookUrl: string;
  cooldownMinutes: number;
  cooldownMs: number;
}

const REQUIRED_VARS = [
  "DISCORD_BOT_TOKEN",
  "GUILD_ID",
  "VOICE_CHANNEL_ID",
  "HOST_USER_IDS",
  "ANNOUNCEMENT_WEBHOOK_URL",
] as const;

const DEFAULT_COOLDOWN_MINUTES = 10;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ConfigError(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing = REQUIRED_VARS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required environment variable(s): ${missing.join(", ")}`,
    );
  }

  const discordBotToken = requireEnv(env, "DISCORD_BOT_TOKEN");
  const guildId = requireEnv(env, "GUILD_ID");
  const voiceChannelId = requireEnv(env, "VOICE_CHANNEL_ID");
  const announcementWebhookUrl = requireEnv(env, "ANNOUNCEMENT_WEBHOOK_URL");

  const hostUserIds = new Set(
    requireEnv(env, "HOST_USER_IDS")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  if (hostUserIds.size === 0) {
    throw new ConfigError("HOST_USER_IDS must contain at least one user ID");
  }

  const rawCooldown = env.COOLDOWN_MINUTES?.trim();
  const cooldownMinutes = rawCooldown
    ? Number(rawCooldown)
    : DEFAULT_COOLDOWN_MINUTES;
  if (!Number.isFinite(cooldownMinutes) || cooldownMinutes < 0) {
    throw new ConfigError(
      "COOLDOWN_MINUTES must be a number of minutes (0 or more)",
    );
  }

  try {
    const url = new URL(announcementWebhookUrl);
    if (url.protocol !== "https:") {
      throw new Error("not https");
    }
  } catch {
    throw new ConfigError(
      "ANNOUNCEMENT_WEBHOOK_URL must be a valid https Discord webhook URL",
    );
  }

  return {
    discordBotToken,
    guildId,
    voiceChannelId,
    hostUserIds,
    announcementWebhookUrl,
    cooldownMinutes,
    cooldownMs: cooldownMinutes * 60_000,
  };
}
