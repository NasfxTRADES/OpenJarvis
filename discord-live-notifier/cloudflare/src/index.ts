import { emptyState, type NotifierState } from "../../src/model.js";
import { postLiveAnnouncement, type PostResult } from "../../src/notifier.js";
import { fetchVoiceChannelId } from "../../src/poller.js";
import {
  GatewaySession,
  gatewayUpgradeUrl,
  type GatewayAction,
} from "./gateway.js";

export interface Env {
  NOTIFIER: DurableObjectNamespace;
  DISCORD_BOT_TOKEN?: string;
  ANNOUNCEMENT_WEBHOOK_URL?: string;
  GUILD_ID?: string;
  VOICE_CHANNEL_ID?: string;
  HOST_USER_IDS?: string;
  COOLDOWN_MINUTES?: string;
}

interface WorkerConfig {
  token: string;
  webhookUrl: string;
  guildId: string;
  voiceChannelId: string;
  hostUserIds: string[];
  cooldownMs: number;
}

const DEFAULTS = {
  guildId: "1496548100142268557",
  voiceChannelId: "1520311207121391686",
  hostUserIds: "1269855930418335805",
  cooldownMinutes: "10",
};

const STATE_KEY = "notifierState";
const DO_NAME = "live-notifier";
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const BASE_RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function readConfig(env: Env): WorkerConfig {
  const token = env.DISCORD_BOT_TOKEN?.trim() ?? "";
  const webhookUrl = env.ANNOUNCEMENT_WEBHOOK_URL?.trim() ?? "";
  const missing: string[] = [];
  if (!token) missing.push("DISCORD_BOT_TOKEN");
  if (!webhookUrl) missing.push("ANNOUNCEMENT_WEBHOOK_URL");
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing Worker secret(s): ${missing.join(", ")}. ` +
        "Add them as GitHub repo secrets, then run the Deploy Live Notifier Worker workflow, " +
        "or run: npx wrangler secret put <NAME> --config cloudflare/wrangler.toml",
    );
  }

  const cooldownMinutes = Number(
    env.COOLDOWN_MINUTES?.trim() || DEFAULTS.cooldownMinutes,
  );
  if (!Number.isFinite(cooldownMinutes) || cooldownMinutes < 0) {
    throw new ConfigError("COOLDOWN_MINUTES must be 0 or more");
  }

  const hostUserIds = (env.HOST_USER_IDS?.trim() || DEFAULTS.hostUserIds)
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (hostUserIds.length === 0) {
    throw new ConfigError("HOST_USER_IDS must contain at least one user ID");
  }

  return {
    token,
    webhookUrl,
    guildId: env.GUILD_ID?.trim() || DEFAULTS.guildId,
    voiceChannelId: env.VOICE_CHANNEL_ID?.trim() || DEFAULTS.voiceChannelId,
    hostUserIds,
    cooldownMs: cooldownMinutes * 60_000,
  };
}

async function fetchGatewayUrl(token: string): Promise<string> {
  const response = await fetch("https://discord.com/api/v10/gateway/bot", {
    headers: { Authorization: `Bot ${token}` },
  });
  if (!response.ok) {
    throw new Error(`GET /gateway/bot failed with HTTP ${response.status}`);
  }
  const data = (await response.json()) as { url?: string };
  if (!data.url) {
    throw new Error("GET /gateway/bot returned no url");
  }
  return data.url;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postWithRetry(
  webhookUrl: string,
  attempts = 3,
): Promise<PostResult> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await postLiveAnnouncement(webhookUrl);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(attempt * 1_000);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Holds one Discord gateway connection open and posts when the host enters
 * the live channel. The Worker cron every minute calls /check as a watchdog:
 * it reconnects the gateway if needed and does a REST voice-state check, so a
 * missed event is caught within a minute.
 */
export class Notifier implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;
  private session: GatewaySession | null = null;
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private firstHeartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = BASE_RECONNECT_DELAY_MS;
  private connecting = false;
  private lastStateJson: string | null = null;
  private lastError: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/check") {
        return Response.json(await this.runCheck());
      }
      // Status does not need secrets; it reports what is missing.
      if (!this.session) {
        const missing = this.missingSecrets();
        if (missing.length > 0) {
          return Response.json({
            ok: false,
            error: `Missing Worker secret(s): ${missing.join(", ")}`,
          });
        }
      }
      return Response.json(this.status());
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      console.error(`[status] ${this.lastError}`);
      return Response.json({ ok: false, error: this.lastError }, { status: 500 });
    }
  }

  private missingSecrets(): string[] {
    const missing: string[] = [];
    if (!this.env.DISCORD_BOT_TOKEN?.trim()) missing.push("DISCORD_BOT_TOKEN");
    if (!this.env.ANNOUNCEMENT_WEBHOOK_URL?.trim()) {
      missing.push("ANNOUNCEMENT_WEBHOOK_URL");
    }
    return missing;
  }

  private async loadSession(): Promise<GatewaySession> {
    if (this.session) {
      return this.session;
    }
    const config = readConfig(this.env);
    const saved = await this.ctx.storage.get<NotifierState>(STATE_KEY);
    const initial = saved ?? emptyState();
    this.lastStateJson = JSON.stringify(initial);
    this.session = new GatewaySession({
      token: config.token,
      guildId: config.guildId,
      voiceChannelId: config.voiceChannelId,
      hostUserIds: config.hostUserIds,
      cooldownMs: config.cooldownMs,
      state: initial,
      logger: console,
      onPost: async () => {
        const result = await postWithRetry(config.webhookUrl);
        console.log(
          `[webhook] posted live announcement (status ${result.status})`,
        );
      },
    });
    return this.session;
  }

  private async persist(session: GatewaySession): Promise<void> {
    const snapshot = session.exportState();
    const json = JSON.stringify(snapshot);
    if (json !== this.lastStateJson) {
      await this.ctx.storage.put(STATE_KEY, snapshot);
      this.lastStateJson = json;
    }
  }

  private async runCheck(): Promise<Record<string, unknown>> {
    const session = await this.loadSession();
    await this.ensureGateway();

    // REST backup: catches a missed gateway event within one minute.
    for (const userId of session.hostUserIds) {
      try {
        const channelId = await fetchVoiceChannelId(
          session.guildId,
          userId,
          session.token,
        );
        await session.handleVoiceState(userId, channelId, Date.now());
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error);
        console.error(
          `[poll] failed to read voice state for user ${userId}:`,
          error,
        );
      }
    }

    await this.persist(session);
    return this.status();
  }

  private status(): Record<string, unknown> {
    const session = this.session;
    return {
      ok: true,
      worker: "nasfx-live-notifier",
      gatewayConnected: this.ws?.readyState === WS_OPEN,
      gatewayReady: Boolean(session?.sessionId),
      guildId: session?.guildId ?? this.env.GUILD_ID ?? DEFAULTS.guildId,
      voiceChannelId:
        session?.voiceChannelId ??
        this.env.VOICE_CHANNEL_ID ??
        DEFAULTS.voiceChannelId,
      hosts: session
        ? [...session.hostUserIds]
        : (this.env.HOST_USER_IDS ?? DEFAULTS.hostUserIds).split(","),
      lastError: this.lastError,
      state: session?.exportState() ?? null,
    };
  }

  private async ensureGateway(): Promise<void> {
    if (this.connecting) {
      return;
    }
    if (this.ws && (this.ws.readyState === WS_CONNECTING || this.ws.readyState === WS_OPEN)) {
      return;
    }
    this.connecting = true;
    try {
      const session = await this.loadSession();
      const baseUrl = session.resumeGatewayUrl ?? (await fetchGatewayUrl(session.token));
      const url = gatewayUpgradeUrl(baseUrl);
      console.log(`[gateway] connecting to ${baseUrl}`);
      const response = await fetch(url, { headers: { Upgrade: "websocket" } });
      const ws = (response as Response & { webSocket?: WebSocket }).webSocket;
      if (!ws) {
        throw new Error(`WebSocket upgrade failed with HTTP ${response.status}`);
      }
      ws.accept();
      this.ws = ws;
      ws.addEventListener("message", (event) => {
        void this.onGatewayMessage(ws, event);
      });
      ws.addEventListener("close", (event) => {
        this.onSocketClosed(ws, event as CloseEvent);
      });
      ws.addEventListener("error", () => {
        console.error("[gateway] socket error");
      });
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      console.error("[gateway] connect failed:", error);
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private async onGatewayMessage(
    ws: WebSocket,
    event: MessageEvent,
  ): Promise<void> {
    if (ws !== this.ws) {
      return;
    }
    try {
      const data = event.data;
      const text =
        typeof data === "string"
          ? data
          : new TextDecoder().decode(data as ArrayBuffer);
      const payload: unknown = JSON.parse(text);
      const session = await this.loadSession();
      const actions = await session.handleMessage(payload);
      if (actions.some((action) => action.type === "start_heartbeat")) {
        this.reconnectDelayMs = BASE_RECONNECT_DELAY_MS;
        this.lastError = null;
      }
      await this.persist(session);
      for (const action of actions) {
        this.applyAction(ws, action);
      }
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      console.error("[gateway] message error:", error);
    }
  }

  private applyAction(ws: WebSocket, action: GatewayAction): void {
    if (ws !== this.ws) {
      return;
    }
    switch (action.type) {
      case "send":
        try {
          ws.send(JSON.stringify(action.payload));
        } catch (error) {
          console.error("[gateway] send failed:", error);
        }
        break;
      case "start_heartbeat":
        this.startHeartbeat(ws, action.intervalMs);
        break;
      case "stop_heartbeat":
        this.stopHeartbeat();
        break;
      case "reconnect":
        console.log(`[gateway] reconnecting (resume=${action.resume})`);
        this.stopHeartbeat();
        try {
          ws.close(4000, "reconnect");
        } catch {
          // The close event handles the reconnect.
        }
        this.scheduleReconnect();
        break;
    }
  }

  private startHeartbeat(ws: WebSocket, intervalMs: number): void {
    this.stopHeartbeat();
    const jitter = Math.floor(Math.random() * intervalMs);
    this.firstHeartbeatTimer = setTimeout(() => {
      this.sendHeartbeat(ws);
    }, jitter);
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat(ws);
    }, intervalMs);
  }

  private sendHeartbeat(ws: WebSocket): void {
    const session = this.session;
    if (!session || ws !== this.ws) {
      return;
    }
    for (const action of session.heartbeat()) {
      this.applyAction(ws, action);
    }
  }

  private stopHeartbeat(): void {
    if (this.firstHeartbeatTimer !== null) {
      clearTimeout(this.firstHeartbeatTimer);
      this.firstHeartbeatTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private onSocketClosed(ws: WebSocket, event: CloseEvent): void {
    if (ws !== this.ws) {
      return;
    }
    this.ws = null;
    this.stopHeartbeat();
    console.log(
      `[gateway] socket closed (code ${event?.code ?? "unknown"}); reconnecting in ${Math.round(this.reconnectDelayMs / 1000)}s`,
    );
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(
      this.reconnectDelayMs * 2,
      MAX_RECONNECT_DELAY_MS,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.ensureGateway();
    }, delay);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const stub = env.NOTIFIER.get(env.NOTIFIER.idFromName(DO_NAME));
    if (url.pathname === "/check") {
      return stub.fetch("https://notifier.internal/check", { method: "POST" });
    }
    return stub.fetch("https://notifier.internal/status");
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    const stub = env.NOTIFIER.get(env.NOTIFIER.idFromName(DO_NAME));
    ctx.waitUntil(
      stub
        .fetch("https://notifier.internal/check", { method: "POST" })
        .then(async (response) => {
          console.log(`[cron] check status ${response.status}: ${await response.text()}`);
        })
        .catch((error) => {
          console.error("[cron] check failed:", error);
        }),
    );
  },
} satisfies ExportedHandler<Env>;
