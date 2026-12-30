import { describe, expect, it } from "vitest";
import {
  GUILDS_INTENT,
  GatewaySession,
  gatewayUpgradeUrl,
} from "../cloudflare/src/gateway.js";
import { emptyState, type NotifierState } from "../src/model.js";

const GUILD = "1496548100142268557";
const LIVE_CHANNEL = "1520311207121391686";
const OTHER_CHANNEL = "111111111111111111";
const HOST_ID = "1269855930418335805";
const OTHER_USER = "222222222222222222";
const TOKEN = "bot-token-test";
const MINUTE = 60_000;

function makeSession(options?: {
  state?: NotifierState;
  failPost?: boolean;
}) {
  const posts: string[] = [];
  const logs: string[] = [];
  let failPost = options?.failPost ?? false;
  const session = new GatewaySession({
    token: TOKEN,
    guildId: GUILD,
    voiceChannelId: LIVE_CHANNEL,
    hostUserIds: [HOST_ID],
    cooldownMs: 10 * MINUTE,
    state: options?.state,
    logger: {
      info: (message) => logs.push(message),
      error: (message) => logs.push(message),
    },
    onPost: async (userId) => {
      if (failPost) {
        throw new Error("webhook down");
      }
      posts.push(userId);
    },
  });
  return {
    session,
    posts,
    logs,
    setFailPost: (value: boolean) => {
      failPost = value;
    },
  };
}

function voiceState(
  userId: string,
  channelId: string | null,
  guildId: string = GUILD,
) {
  return {
    op: 0,
    s: 2,
    t: "VOICE_STATE_UPDATE",
    d: { guild_id: guildId, user_id: userId, channel_id: channelId },
  };
}

describe("gateway upgrade URL", () => {
  it("turns wss URLs into https URLs with v10 JSON encoding", () => {
    expect(gatewayUpgradeUrl("wss://gateway.discord.gg")).toBe(
      "https://gateway.discord.gg/?v=10&encoding=json",
    );
    expect(gatewayUpgradeUrl("wss://gateway.discord.gg/")).toBe(
      "https://gateway.discord.gg/?v=10&encoding=json",
    );
    expect(gatewayUpgradeUrl("https://gateway.example.test")).toBe(
      "https://gateway.example.test/?v=10&encoding=json",
    );
  });
});

describe("gateway handshake", () => {
  it("identifies with only the GUILDS intent on HELLO", async () => {
    const { session } = makeSession();
    const actions = await session.handleMessage({
      op: 10,
      d: { heartbeat_interval: 41_250 },
    });

    expect(actions[0]).toEqual({ type: "start_heartbeat", intervalMs: 41_250 });
    expect(actions[1]).toMatchObject({
      type: "send",
      payload: {
        op: 2,
        d: { token: TOKEN, intents: GUILDS_INTENT },
      },
    });
    const identify = actions[1] as {
      payload: { d: { intents: number; token: string } };
    };
    expect(identify.payload.d.intents).toBe(1);
    expect(identify.payload.d.token).toBe(TOKEN);
  });

  it("saves the session and resumes it on the next HELLO", async () => {
    const { session } = makeSession();
    await session.handleMessage({
      op: 0,
      s: 5,
      t: "READY",
      d: {
        session_id: "session-abc",
        resume_gateway_url: "wss://resume.example.test",
      },
    });
    expect(session.sessionId).toBe("session-abc");
    expect(session.resumeGatewayUrl).toBe("wss://resume.example.test");

    const actions = await session.handleMessage({
      op: 10,
      d: { heartbeat_interval: 41_250 },
    });
    expect(actions[1]).toEqual({
      type: "send",
      payload: {
        op: 6,
        d: { token: TOKEN, session_id: "session-abc", seq: 5 },
      },
    });
  });

  it("handles reconnect, resume and invalid session", async () => {
    const { session } = makeSession();
    await session.handleMessage({
      op: 0,
      s: 1,
      t: "READY",
      d: { session_id: "session-1", resume_gateway_url: "wss://r.test" },
    });

    expect(await session.handleMessage({ op: 7 })).toEqual([
      { type: "reconnect", resume: true },
    ]);
    expect(await session.handleMessage({ op: 9, d: true })).toEqual([
      { type: "reconnect", resume: true },
    ]);
    expect(session.sessionId).toBe("session-1");

    expect(await session.handleMessage({ op: 9, d: false })).toEqual([
      { type: "reconnect", resume: false },
    ]);
    expect(session.sessionId).toBeNull();
    expect(session.resumeGatewayUrl).toBeNull();

    const actions = await session.handleMessage({
      op: 10,
      d: { heartbeat_interval: 1_000 },
    });
    expect((actions[1] as { payload: { op: number } }).payload.op).toBe(2);
  });
});

describe("gateway heartbeats", () => {
  it("sends heartbeats with the latest sequence and answers heartbeat requests", async () => {
    const { session } = makeSession();
    await session.handleMessage({
      op: 0,
      s: 7,
      t: "GUILD_CREATE",
      d: {},
    });

    expect(await session.handleMessage({ op: 1 })).toEqual([
      { type: "send", payload: { op: 1, d: 7 } },
    ]);
    expect(session.heartbeat()).toEqual([
      { type: "send", payload: { op: 1, d: 7 } },
    ]);
  });

  it("asks for a reconnect when Discord stops sending heartbeat ACKs", async () => {
    const { session } = makeSession();
    expect(session.heartbeat()).toEqual([
      { type: "send", payload: { op: 1, d: null } },
    ]);
    expect(session.heartbeat()).toEqual([{ type: "reconnect", resume: true }]);

    await session.handleMessage({ op: 11 });
    expect(session.heartbeat()).toEqual([
      { type: "send", payload: { op: 1, d: null } },
    ]);
  });
});

describe("voice state events", () => {
  it("posts once when the host enters the live channel", async () => {
    const { session, posts } = makeSession();

    await session.handleMessage(voiceState(HOST_ID, LIVE_CHANNEL));
    expect(posts).toEqual([HOST_ID]);

    // Still in the channel: no second post.
    await session.handleMessage(voiceState(HOST_ID, LIVE_CHANNEL));
    expect(posts).toHaveLength(1);

    // Other channels, other users and other guilds are ignored.
    await session.handleMessage(voiceState(HOST_ID, OTHER_CHANNEL));
    await session.handleMessage(voiceState(OTHER_USER, LIVE_CHANNEL));
    await session.handleMessage(voiceState(HOST_ID, LIVE_CHANNEL, "other-guild"));
    expect(posts).toHaveLength(1);
  });

  it("respects the 10 minute cooldown and posts again after it", async () => {
    const { session, posts } = makeSession();

    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 0);
    await session.handleVoiceState(HOST_ID, null, MINUTE);
    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 6 * MINUTE);
    expect(posts).toEqual([HOST_ID]);

    await session.handleVoiceState(HOST_ID, null, 20 * MINUTE);
    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 20 * MINUTE);
    expect(posts).toEqual([HOST_ID, HOST_ID]);
  });

  it("retries on the next check when the webhook post fails", async () => {
    const { session, posts, logs, setFailPost } = makeSession({
      failPost: true,
    });

    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 0);
    expect(posts).toEqual([]);
    expect(session.exportState().hosts[HOST_ID].lastPostedAt).toBeUndefined();
    expect(session.exportState().hosts[HOST_ID].lastChannelId).toBeNull();
    expect(logs.some((line) => line.includes("failed to post"))).toBe(true);

    setFailPost(false);
    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 20_000);
    expect(posts).toEqual([HOST_ID]);
  });

  it("does not post again after a restart while the host is still live", async () => {
    const first = makeSession();
    await first.session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 0);
    const saved = JSON.parse(
      JSON.stringify(first.session.exportState()),
    ) as NotifierState;
    expect(saved.hosts[HOST_ID].lastChannelId).toBe(LIVE_CHANNEL);

    const second = makeSession({ state: saved });
    await second.session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 2 * MINUTE);
    expect(second.posts).toEqual([]);
  });

  it("starts from empty state and posts when the host is live", async () => {
    const { session, posts } = makeSession({ state: emptyState() });
    await session.handleVoiceState(HOST_ID, LIVE_CHANNEL, 0);
    expect(posts).toEqual([HOST_ID]);
  });
});
