import type { NotifierState } from "../../src/model.js";
import { LivePoller, type PollDecision } from "../../src/poller.js";

/** GUILDS intent. Discord sends VOICE_STATE_UPDATE under this intent. */
export const GUILDS_INTENT = 1;

export type GatewayAction =
  | { type: "send"; payload: Record<string, unknown> }
  | { type: "start_heartbeat"; intervalMs: number }
  | { type: "stop_heartbeat" }
  | { type: "reconnect"; resume: boolean };

/**
 * URL for the outbound WebSocket fetch. Cloudflare's fetch rejects wss://
 * URLs; it opens the WebSocket from https:// when Upgrade: websocket is set.
 */
export function gatewayUpgradeUrl(baseUrl: string): string {
  const httpsBase = baseUrl
    .trim()
    .replace(/^wss:\/\//i, "https://")
    .replace(/\/+$/, "");
  return `${httpsBase}/?v=10&encoding=json`;
}

export interface GatewayLogger {
  info(message: string): void;
  error(message: string, error?: unknown): void;
}

export interface GatewaySessionOptions {
  token: string;
  guildId: string;
  voiceChannelId: string;
  hostUserIds: Iterable<string>;
  cooldownMs: number;
  state?: NotifierState;
  logger?: GatewayLogger;
  onPost: (userId: string) => Promise<void>;
}

interface GatewayMessage {
  op?: unknown;
  d?: unknown;
  s?: unknown;
  t?: unknown;
}

/**
 * Pure Discord gateway logic for one bot connection. The connection layer
 * (a Durable Object) opens the WebSocket, sends the returned actions, runs
 * the heartbeat timer and reconnects. Everything here can be unit tested
 * without a token.
 */
export class GatewaySession {
  readonly token: string;
  readonly guildId: string;
  readonly voiceChannelId: string;
  readonly hostUserIds: Set<string>;
  seq: number | null = null;
  sessionId: string | null = null;
  resumeGatewayUrl: string | null = null;

  private readonly poller: LivePoller;
  private readonly logger: GatewayLogger;
  private readonly onPost: (userId: string) => Promise<void>;
  private awaitingAck = false;

  constructor(options: GatewaySessionOptions) {
    this.token = options.token;
    this.guildId = options.guildId;
    this.voiceChannelId = options.voiceChannelId;
    this.hostUserIds = new Set(options.hostUserIds);
    this.logger = options.logger ?? console;
    this.onPost = options.onPost;
    this.poller = new LivePoller({
      voiceChannelId: options.voiceChannelId,
      hostUserIds: this.hostUserIds,
      cooldownMs: options.cooldownMs,
      logger: this.logger,
      state: options.state,
    });
  }

  exportState(): NotifierState {
    return this.poller.exportState();
  }

  /** Handles one decoded gateway payload and returns the actions to perform. */
  async handleMessage(raw: unknown): Promise<GatewayAction[]> {
    if (typeof raw !== "object" || raw === null) {
      return [];
    }
    const message = raw as GatewayMessage;
    const op = typeof message.op === "number" ? message.op : -1;
    const d = message.d as Record<string, unknown> | undefined;

    if (op === 0 && typeof message.s === "number") {
      this.seq = message.s;
    }

    switch (op) {
      case 10: {
        // HELLO
        const intervalMs = Number(d?.heartbeat_interval);
        if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
          return [];
        }
        this.awaitingAck = false;
        return [
          { type: "start_heartbeat", intervalMs },
          this.identifyOrResumeAction(),
        ];
      }
      case 1:
        // HEARTBEAT request from Discord
        return [{ type: "send", payload: { op: 1, d: this.seq } }];
      case 11:
        // HEARTBEAT_ACK
        this.awaitingAck = false;
        return [];
      case 7:
        // RECONNECT
        return [{ type: "reconnect", resume: true }];
      case 9: {
        // INVALID_SESSION; d is true when the session can be resumed.
        const resumable = message.d === true;
        if (!resumable) {
          this.sessionId = null;
          this.resumeGatewayUrl = null;
          this.seq = null;
        }
        return [{ type: "reconnect", resume: resumable }];
      }
      case 0: {
        const eventName = typeof message.t === "string" ? message.t : "";
        if (eventName === "READY" && d) {
          this.sessionId =
            typeof d.session_id === "string" ? d.session_id : null;
          this.resumeGatewayUrl =
            typeof d.resume_gateway_url === "string"
              ? d.resume_gateway_url
              : null;
          this.logger.info(
            `[gateway] ready as bot (session ${this.sessionId ?? "unknown"})`,
          );
        } else if (eventName === "RESUMED") {
          this.logger.info("[gateway] session resumed");
        } else if (eventName === "VOICE_STATE_UPDATE" && d) {
          await this.handleVoiceStateEvent(d);
        }
        return [];
      }
      default:
        return [];
    }
  }

  /** Builds the next heartbeat. Returns a reconnect action when Discord stopped answering. */
  heartbeat(): GatewayAction[] {
    if (this.awaitingAck) {
      return [{ type: "reconnect", resume: true }];
    }
    this.awaitingAck = true;
    return [{ type: "send", payload: { op: 1, d: this.seq } }];
  }

  /** Applies an observed voice channel for one user. Used by gateway events and the REST check. */
  async handleVoiceState(
    userId: string,
    channelId: string | null,
    nowMs: number = Date.now(),
  ): Promise<PollDecision> {
    const decision = this.poller.handlePoll(userId, channelId, nowMs);
    if (decision.action === "post") {
      try {
        await this.onPost(decision.userId);
        this.logger.info(
          `[webhook] posted live announcement for host ${decision.userId}`,
        );
      } catch (error) {
        this.poller.markPostFailed(decision.userId);
        this.logger.error(
          `[webhook] failed to post live announcement for host ${decision.userId}:`,
          error,
        );
      }
    }
    return decision;
  }

  private identifyOrResumeAction(): GatewayAction {
    if (this.sessionId) {
      return {
        type: "send",
        payload: {
          op: 6,
          d: { token: this.token, session_id: this.sessionId, seq: this.seq },
        },
      };
    }
    return {
      type: "send",
      payload: {
        op: 2,
        d: {
          token: this.token,
          intents: GUILDS_INTENT,
          properties: {
            os: "linux",
            browser: "nasfx-live-notifier",
            device: "cloudflare-worker",
          },
        },
      },
    };
  }

  private async handleVoiceStateEvent(
    d: Record<string, unknown>,
  ): Promise<void> {
    if (d.guild_id !== this.guildId) {
      return;
    }
    const userId = typeof d.user_id === "string" ? d.user_id : null;
    if (!userId) {
      return;
    }
    const channelId =
      typeof d.channel_id === "string" && d.channel_id.length > 0
        ? d.channel_id
        : null;
    await this.handleVoiceState(userId, channelId, Date.now());
  }
}
