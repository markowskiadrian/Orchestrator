import http from "node:http";
import https from "node:https";
import { decryptEnvelope, deriveHubKeys, encryptEnvelope } from "./hub-crypto";
import type {
  HubConnectionStatus,
  HubMessage,
  HubMessageInput,
  HubPeer,
  HubTaskInput,
  HubTaskRequest,
  HubTaskStatus,
  HubTaskTargetAgent
} from "./hub-types";

const REQUEST_TIMEOUT_MS = 10_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 10_000];

export class HubClientError extends Error {
  code?: string;
  statusCode?: number;

  constructor(message: string, code?: string, statusCode?: number) {
    super(message);
    this.name = "HubClientError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface HubClientOptions {
  hostUrl: string;
  roomKey: string;
  password?: string;
  peerId: string;
  peerName: string;
  platform: string;
  agents?: string[];
  availableClis?: HubTaskTargetAgent[];
  onStatusChange?: (status: HubConnectionStatus, error?: string | null) => void;
  onSync?: (data: {
    roomName: string;
    hasPassword?: boolean;
    peers: HubPeer[];
    messages: HubMessage[];
    tasks?: HubTaskRequest[];
  }) => void;
  onMessage?: (message: HubMessage, peers?: HubPeer[]) => void;
  onPeers?: (peers: HubPeer[]) => void;
  onTask?: (task: HubTaskRequest, tasks: HubTaskRequest[]) => void;
  onMeta?: (meta: { hasPassword: boolean }) => void;
  onCleared?: () => void;
}

function getTransport(url: URL) {
  return url.protocol === "https:" ? https : http;
}

export class HubClient {
  private hostUrl: string;
  private authToken: string;
  private encKey: Buffer;
  private peerId: string;
  private peerName: string;
  private platform: string;
  private password?: string;
  private agents: string[];
  private availableClis: HubTaskTargetAgent[];
  private sseReq: http.ClientRequest | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private closed = false;
  private options: HubClientOptions;

  constructor(options: HubClientOptions) {
    this.options = options;
    this.hostUrl = options.hostUrl.replace(/\/+$/, "");
    const keys = deriveHubKeys(options.roomKey);
    this.authToken = keys.authToken;
    this.encKey = keys.encKey;
    this.peerId = options.peerId;
    this.peerName = options.peerName;
    this.platform = options.platform;
    this.password = options.password;
    this.agents = options.agents ?? [];
    this.availableClis = options.availableClis ?? [];
  }

  async connect(): Promise<{
    roomName: string;
    hasPassword?: boolean;
    peers: HubPeer[];
    messages: HubMessage[];
    tasks?: HubTaskRequest[];
  }> {
    this.closed = false;
    this.options.onStatusChange?.("starting", null);

    const envelope = encryptEnvelope(
      {
        peerId: this.peerId,
        name: this.peerName,
        platform: this.platform,
        agents: this.agents,
        availableClis: this.availableClis,
        ...(this.password ? { password: this.password } : {})
      },
      this.encKey
    );

    const raw = await this.jsonRequest("POST", "/v1/join", envelope);
    const data = decryptEnvelope<{
      roomName: string;
      hasPassword?: boolean;
      peers: HubPeer[];
      messages: HubMessage[];
      tasks?: HubTaskRequest[];
    }>(raw, this.encKey);

    this.options.onSync?.(data);
    this.options.onStatusChange?.("connected", null);
    this.startHeartbeat();
    this.openEventStream();
    return data;
  }

  async createTask(input: HubTaskInput): Promise<HubTaskRequest> {
    const envelope = encryptEnvelope(
      {
        fromPeerId: this.peerId,
        fromPeerName: this.peerName,
        platform: this.platform,
        ...input
      },
      this.encKey
    );
    const raw = await this.jsonRequest("POST", "/v1/tasks", envelope);
    const decrypted = decryptEnvelope<{ task: HubTaskRequest }>(raw, this.encKey);
    return decrypted.task;
  }

  async updateTaskStatus(
    taskId: string,
    patch: { status: HubTaskStatus; autoApproved?: boolean; outputSummary?: string; errorMessage?: string }
  ): Promise<HubTaskRequest> {
    const envelope = encryptEnvelope(
      {
        taskId,
        actorPeerId: this.peerId,
        ...patch
      },
      this.encKey
    );
    const raw = await this.jsonRequest("POST", "/v1/tasks/status", envelope);
    const decrypted = decryptEnvelope<{ task: HubTaskRequest }>(raw, this.encKey);
    return decrypted.task;
  }

  async sendMessage(input: HubMessageInput): Promise<HubMessage> {
    const envelope = encryptEnvelope(
      {
        senderId: this.peerId,
        senderName: this.peerName,
        platform: this.platform,
        ...input
      },
      this.encKey
    );
    const raw = await this.jsonRequest("POST", "/v1/messages", envelope);
    const decrypted = decryptEnvelope<{ message: HubMessage }>(raw, this.encKey);
    return decrypted.message;
  }

  async clearMessages(): Promise<void> {
    await this.jsonRequest("DELETE", "/v1/messages");
  }

  async disconnect(): Promise<void> {
    this.closed = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }

    try {
      const envelope = encryptEnvelope({ peerId: this.peerId }, this.encKey);
      await this.jsonRequest("POST", "/v1/leave", envelope, 2_000);
    } catch {
      // Best-effort leave notice.
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.closed) return;
      const envelope = encryptEnvelope(
        {
          peerId: this.peerId,
          name: this.peerName,
          platform: this.platform,
          agents: this.agents,
          availableClis: this.availableClis
        },
        this.encKey
      );
      void this.jsonRequest("POST", "/v1/heartbeat", envelope).catch(() => {
        // Reconnect loop handles lost host connectivity.
      });
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  private openEventStream(): void {
    if (this.closed) return;
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }

    const url = new URL(`${this.hostUrl}/v1/events`);
    url.searchParams.set("peerId", this.peerId);
    const transport = getTransport(url);

    const req = transport.request(
      url,
      {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "X-Hub-Auth": this.authToken
        }
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          const msg = res.statusCode === 401
            ? "Room key was rejected by host."
            : `Event stream closed (HTTP ${res.statusCode}).`;
          if (res.statusCode === 401) {
            this.closed = true;
            this.options.onStatusChange?.("error", msg);
            return;
          }
          this.scheduleReconnect(msg);
          return;
        }

        this.reconnectAttempt = 0;
        this.options.onStatusChange?.("connected", null);

        let buffer = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const rawEvent = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            this.handleSseFrame(rawEvent);
            boundary = buffer.indexOf("\n\n");
          }
        });
        res.on("end", () => {
          if (!this.closed) this.scheduleReconnect("Connection to host lost.");
        });
        res.on("error", (err) => {
          if (!this.closed) this.scheduleReconnect(err.message);
        });
      }
    );

    // Keep SSE stream open indefinitely without Node's default timeout killing it.
    req.setTimeout(0);
    req.on("error", (err) => {
      if (!this.closed) this.scheduleReconnect(err.message);
    });
    req.end();
    this.sseReq = req;
  }

  private handleSseFrame(rawEvent: string): void {
    const lines = rawEvent.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith(":") || !line.trim()) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;

    try {
      const parsed = JSON.parse(dataLines.join("\n"));
      if (eventName === "message") {
        const data = decryptEnvelope<{ message: HubMessage; peers?: HubPeer[] }>(parsed, this.encKey);
        this.options.onMessage?.(data.message, data.peers);
      } else if (eventName === "peers") {
        const data = decryptEnvelope<{ peers: HubPeer[] }>(parsed, this.encKey);
        this.options.onPeers?.(data.peers);
      } else if (eventName === "task") {
        const data = decryptEnvelope<{ task: HubTaskRequest; tasks: HubTaskRequest[] }>(parsed, this.encKey);
        this.options.onTask?.(data.task, data.tasks);
      } else if (eventName === "meta") {
        const data = decryptEnvelope<{ hasPassword: boolean }>(parsed, this.encKey);
        this.options.onMeta?.(data);
      } else if (eventName === "cleared") {
        this.options.onCleared?.();
      }
    } catch {
      // Ignore malformed/undecryptable frames safely.
    }
  }

  private scheduleReconnect(reason?: string): void {
    if (this.closed || this.reconnectTimer) return;
    const delay = BACKOFF_MS[Math.min(this.reconnectAttempt, BACKOFF_MS.length - 1)];
    this.reconnectAttempt += 1;
    this.options.onStatusChange?.("reconnecting", reason ?? null);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      void this.rejoinAfterReconnect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private async rejoinAfterReconnect(): Promise<void> {
    try {
      const raw = await this.jsonRequest("GET", "/v1/messages?limit=150");
      const data = decryptEnvelope<{
        roomName: string;
        hasPassword?: boolean;
        peers: HubPeer[];
        messages: HubMessage[];
        tasks?: HubTaskRequest[];
      }>(raw, this.encKey);
      this.options.onSync?.(data);
      this.openEventStream();
    } catch (err) {
      this.scheduleReconnect(err instanceof Error ? err.message : "Reconnecting failed.");
    }
  }

  private jsonRequest(
    method: string,
    pathname: string,
    body?: unknown,
    timeoutMs: number = REQUEST_TIMEOUT_MS
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const url = new URL(`${this.hostUrl}${pathname}`);
      const transport = getTransport(url);
      const serialized = body !== undefined ? JSON.stringify(body) : null;
      const headers: Record<string, string | number> = {
        "X-Hub-Auth": this.authToken,
        Accept: "application/json"
      };
      if (serialized !== null) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(serialized);
      }

      const req = transport.request(url, { method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: Record<string, unknown> = {};
          if (text) {
            try {
              parsed = JSON.parse(text) as Record<string, unknown>;
            } catch {
              reject(new Error(`Unexpected response from host (HTTP ${res.statusCode}).`));
              return;
            }
          }
          if ((res.statusCode ?? 500) >= 400) {
            const serverError = typeof parsed.error === "string" ? parsed.error : `HTTP ${res.statusCode}`;
            const code = typeof parsed.code === "string" ? parsed.code : undefined;
            reject(new HubClientError(serverError, code, res.statusCode));
            return;
          }
          resolve(parsed);
        });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error("Request to hub host timed out."));
      });
      req.on("error", reject);
      if (serialized !== null) req.write(serialized);
      req.end();
    });
  }
}
