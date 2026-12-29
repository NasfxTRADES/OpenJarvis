import { describe, expect, it } from "vitest";
import {
  LIVE_MESSAGE,
  LiveNotifier,
  WEBHOOK_USERNAME,
  postLiveAnnouncement,
  type VoiceStateLike,
} from "../src/notifier.js";

const GUILD_ID = "guild-1";
const LIVE_CHANNEL = "live-channel";
const OTHER_CHANNEL = "other-channel";
const HOST_ID = "host-1";
const OTHER_HOST_ID = "host-2";
const MEMBER_ID = "member-1";
const MINUTE = 60_000;

function makeNotifier() {
  return new LiveNotifier({
    guildId: GUILD_ID,
    voiceChannelId: LIVE_CHANNEL,
    hostUserIds: [HOST_ID, OTHER_HOST_ID],
    cooldownMs: 10 * MINUTE,
    logger: { info: () => {} },
  });
}

function state(
  userId: string,
  channelId: string | null,
  options: Partial<VoiceStateLike> = {},
): VoiceStateLike {
  return {
    guildId: GUILD_ID,
    channelId,
    userId,
    isBot: false,
    ...options,
  };
}

describe("LiveNotifier trigger logic", () => {
  it("posts when a host joins the live channel", () => {
    const notifier = makeNotifier();
    const decision = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null),
      state(HOST_ID, LIVE_CHANNEL),
      1_000,
    );
    expect(decision).toEqual({ action: "post", userId: HOST_ID });
  });

  it("does not post when another member joins the live channel", () => {
    const notifier = makeNotifier();
    const decision = notifier.handleVoiceStateUpdate(
      state(MEMBER_ID, null),
      state(MEMBER_ID, LIVE_CHANNEL),
      1_000,
    );
    expect(decision).toEqual({
      action: "skip",
      userId: MEMBER_ID,
      reason: "not-host",
    });
  });

  it("does not post when a bot joins the live channel", () => {
    const notifier = makeNotifier();
    const decision = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null, { isBot: true }),
      state(HOST_ID, LIVE_CHANNEL, { isBot: true }),
      1_000,
    );
    expect(decision.action).toBe("skip");
  });

  it("does not post when a host joins the live channel in another guild", () => {
    const notifier = makeNotifier();
    const decision = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null, { guildId: "other-guild" }),
      state(HOST_ID, LIVE_CHANNEL, { guildId: "other-guild" }),
      1_000,
    );
    expect(decision).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "wrong-guild",
    });
  });

  it("does not post on mute, deafen or channel switch", () => {
    const notifier = makeNotifier();

    // Mute/deafen: stays in the live channel.
    expect(
      notifier.handleVoiceStateUpdate(
        state(HOST_ID, LIVE_CHANNEL),
        state(HOST_ID, LIVE_CHANNEL),
        1_000,
      ).action,
    ).toBe("skip");

    // Switches between two non-live channels.
    expect(
      notifier.handleVoiceStateUpdate(
        state(HOST_ID, OTHER_CHANNEL),
        state(HOST_ID, "another-channel"),
        2_000,
      ).action,
    ).toBe("skip");

    // Leaves the live channel.
    expect(
      notifier.handleVoiceStateUpdate(
        state(HOST_ID, LIVE_CHANNEL),
        state(HOST_ID, OTHER_CHANNEL),
        3_000,
      ).action,
    ).toBe("skip");
  });

  it("does not post when a host reconnects inside the cooldown", () => {
    const notifier = makeNotifier();
    const first = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null),
      state(HOST_ID, LIVE_CHANNEL),
      0,
    );
    expect(first.action).toBe("post");

    // Leaves, then rejoins 5 minutes later (inside the 10 minute cooldown).
    notifier.handleVoiceStateUpdate(
      state(HOST_ID, LIVE_CHANNEL),
      state(HOST_ID, null),
      1 * MINUTE,
    );
    const rejoin = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null),
      state(HOST_ID, LIVE_CHANNEL),
      6 * MINUTE,
    );
    expect(rejoin).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "cooldown",
    });
  });

  it("posts when a host leaves and returns after the cooldown", () => {
    const notifier = makeNotifier();
    expect(
      notifier.handleVoiceStateUpdate(
        state(HOST_ID, null),
        state(HOST_ID, LIVE_CHANNEL),
        0,
      ).action,
    ).toBe("post");

    notifier.handleVoiceStateUpdate(
      state(HOST_ID, LIVE_CHANNEL),
      state(HOST_ID, null),
      5 * MINUTE,
    );

    const returnDecision = notifier.handleVoiceStateUpdate(
      state(HOST_ID, null),
      state(HOST_ID, LIVE_CHANNEL),
      10 * MINUTE,
    );
    expect(returnDecision).toEqual({ action: "post", userId: HOST_ID });
  });

  it("applies the cooldown per host", () => {
    const notifier = makeNotifier();
    expect(
      notifier.handleVoiceStateUpdate(
        state(HOST_ID, null),
        state(HOST_ID, LIVE_CHANNEL),
        0,
      ).action,
    ).toBe("post");

    expect(
      notifier.handleVoiceStateUpdate(
        state(OTHER_HOST_ID, null),
        state(OTHER_HOST_ID, LIVE_CHANNEL),
        1 * MINUTE,
      ).action,
    ).toBe("post");
  });
});

describe("Announcement message and webhook", () => {
  it("uses the exact promo message starting with @everyone and the ATLAS username", async () => {
    expect(LIVE_MESSAGE).toBe(
      [
        "@everyone",
        "🔴 NASFX IS LIVE",
        "🇺🇸 NEW YORK SESSION",
        "Live analysis & trade execution.",
        "⬇️ JOIN HERE",
        "https://discord.gg/K66fZxwfz",
      ].join("\n"),
    );
    expect(WEBHOOK_USERNAME).toBe("ATLAS");

    let captured: { url: string; init?: RequestInit } | undefined;
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), init };
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const result = await postLiveAnnouncement(
      "https://discord.com/api/webhooks/123/abc",
      fakeFetch,
    );
    expect(result).toEqual({ ok: true, status: 204 });
    expect(captured?.url).toBe("https://discord.com/api/webhooks/123/abc");
    const body = JSON.parse(String(captured?.init?.body));
    expect(body.username).toBe("ATLAS");
    expect(body.content).toBe(LIVE_MESSAGE);
    expect(body.content.split("\n")[0]).toBe("@everyone");
    expect(body.allowed_mentions).toEqual({ parse: ["everyone"] });
  });
});
