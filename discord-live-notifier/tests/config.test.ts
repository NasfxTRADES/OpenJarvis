import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const BASE_ENV = {
  DISCORD_BOT_TOKEN: "token",
  GUILD_ID: "123",
  VOICE_CHANNEL_ID: "456",
  HOST_USER_IDS: "111, 222",
  ANNOUNCEMENT_WEBHOOK_URL: "https://discord.com/api/webhooks/1/abc",
};

describe("loadConfig", () => {
  it("loads required values and applies defaults", () => {
    const config = loadConfig(BASE_ENV);
    expect(config.guildId).toBe("123");
    expect(config.voiceChannelId).toBe("456");
    expect([...config.hostUserIds]).toEqual(["111", "222"]);
    expect(config.cooldownMinutes).toBe(10);
    expect(config.cooldownMs).toBe(600_000);
    expect(config.pollIntervalSeconds).toBe(20);
    expect(config.pollIntervalMs).toBe(20_000);
    expect(config.maxRuntimeMinutes).toBe(345);
    expect(config.sessionStartUtcMinutes).toBe(720);
    expect(config.sessionEndUtcMinutes).toBe(1395);
  });

  it("reads custom cooldown, poll interval and runtime", () => {
    const config = loadConfig({
      ...BASE_ENV,
      COOLDOWN_MINUTES: "5",
      POLL_INTERVAL_SECONDS: "15",
      MAX_RUNTIME_MINUTES: "60",
    });
    expect(config.cooldownMs).toBe(300_000);
    expect(config.pollIntervalMs).toBe(15_000);
    expect(config.maxRuntimeMs).toBe(3_600_000);
  });

  it("fails loudly when a required variable is missing", () => {
    const env = { ...BASE_ENV, DISCORD_BOT_TOKEN: "" };
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(/DISCORD_BOT_TOKEN/);
  });

  it("rejects a non-https webhook URL", () => {
    expect(() =>
      loadConfig({ ...BASE_ENV, ANNOUNCEMENT_WEBHOOK_URL: "http://example.com" }),
    ).toThrow(ConfigError);
  });

  it("reads the session window and rejects a bad one", () => {
    const config = loadConfig({
      ...BASE_ENV,
      SESSION_START_UTC: "12:30",
      SESSION_END_UTC: "23:00",
    });
    expect(config.sessionStartUtcMinutes).toBe(750);
    expect(config.sessionEndUtcMinutes).toBe(1380);
    expect(() =>
      loadConfig({ ...BASE_ENV, SESSION_START_UTC: "23:30", SESSION_END_UTC: "23:00" }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...BASE_ENV, SESSION_END_UTC: "late" }),
    ).toThrow(ConfigError);
  });
});
