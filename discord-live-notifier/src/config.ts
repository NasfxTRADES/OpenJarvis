import { parseClockMinutes } from "./session.js";

export interface Config {
  discordBotToken: string;
  guildId: string;
  voiceChannelId: string;
  hostUserIds: Set<string>;
  announcementWebhookUrl: string;
  cooldownMinutes: number;
  cooldownMs: number;
  pollIntervalSeconds: number;
  pollIntervalMs: number;
  maxRuntimeMinutes: number;
  maxRuntimeMs: number;
  sessionStartUtcMinutes: number;
  sessionEndUtcMinutes: number;
  stateFile: string;
}

const REQUIRED_VARS = [
  "DISCORD_BOT_TOKEN",
  "GUILD_ID",
  "VOICE_CHANNEL_ID",
  "HOST_USER_IDS",
  "ANNOUNCEMENT_WEBHOOK_URL",
] as const;

const DEFAULT_COOLDOWN_MINUTES = 10;
const DEFAULT_POLL_INTERVAL_SECONDS = 20;
const DEFAULT_MAX_RUNTIME_MINUTES = 345;
const DEFAULT_SESSION_START_UTC = "12:00";
const DEFAULT_SESSION_END_UTC = "23:15";
const DEFAULT_STATE_FILE = ".state/live-notifier-state.json";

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

function numberEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  defaultValue: number,
  options: { min: number; allowZero?: boolean },
): number {
  const raw = env[name]?.trim();
  const value = raw ? Number(raw) : defaultValue;
  const tooSmall = options.allowZero ? value < options.min : value <= options.min;
  if (!Number.isFinite(value) || tooSmall) {
    const rule = options.allowZero
      ? `${options.min} or more`
      : `greater than ${options.min}`;
    throw new ConfigError(`${name} must be a number (${rule})`);
  }
  return value;
}

function clockEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  defaultValue: string,
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    const minutes = parseClockMinutes(defaultValue);
    if (minutes === null) {
      throw new ConfigError(`Invalid default for ${name}: ${defaultValue}`);
    }
    return minutes;
  }
  const minutes = parseClockMinutes(raw);
  if (minutes === null) {
    throw new ConfigError(`${name} must be a UTC time like 12:00`);
  }
  return minutes;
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

  const cooldownMinutes = numberEnv(
    env,
    "COOLDOWN_MINUTES",
    DEFAULT_COOLDOWN_MINUTES,
    { min: 0, allowZero: true },
  );
  const pollIntervalSeconds = numberEnv(
    env,
    "POLL_INTERVAL_SECONDS",
    DEFAULT_POLL_INTERVAL_SECONDS,
    { min: 0 },
  );
  const maxRuntimeMinutes = numberEnv(
    env,
    "MAX_RUNTIME_MINUTES",
    DEFAULT_MAX_RUNTIME_MINUTES,
    { min: 0 },
  );
  const sessionStartUtcMinutes = clockEnv(
    env,
    "SESSION_START_UTC",
    DEFAULT_SESSION_START_UTC,
  );
  const sessionEndUtcMinutes = clockEnv(
    env,
    "SESSION_END_UTC",
    DEFAULT_SESSION_END_UTC,
  );
  if (sessionEndUtcMinutes <= sessionStartUtcMinutes) {
    throw new ConfigError(
      "SESSION_END_UTC must be later than SESSION_START_UTC on the same UTC day",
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
    pollIntervalSeconds,
    pollIntervalMs: pollIntervalSeconds * 1000,
    maxRuntimeMinutes,
    maxRuntimeMs: maxRuntimeMinutes * 60_000,
    sessionStartUtcMinutes,
    sessionEndUtcMinutes,
    stateFile: env.STATE_FILE?.trim() || DEFAULT_STATE_FILE,
  };
}
