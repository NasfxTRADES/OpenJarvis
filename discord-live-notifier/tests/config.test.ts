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
  it("loads required values and defaults the cooldown to 10 minutes", () => {
    const config = loadConfig(BASE_ENV);
    expect(config.guildId).toBe("123");
    expect(config.voiceChannelId).toBe("456");
    expect([...config.hostUserIds]).toEqual(["111", "222"]);
    expect(config.cooldownMinutes).toBe(10);
    expect(config.cooldownMs).toBe(600_000);
  });

  it("reads a custom cooldown", () => {
    const config = loadConfig({ ...BASE_ENV, COOLDOWN_MINUTES: "5" });
    expect(config.cooldownMs).toBe(300_000);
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
});
