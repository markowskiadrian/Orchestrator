import crypto from "node:crypto";
import http from "node:http";
import {
  decryptEnvelope,
  deriveHubKeys,
  encryptEnvelope,
  hashRoomPassword,
  verifyAuthToken,
  verifyRoomPassword,
  type PasswordHashRecord
} from "./hub-crypto";
import {
  HUB_DEFAULT_PORT,
  HUB_MAX_FILES,
  HUB_MAX_MESSAGES,
  HUB_MAX_TASKS,
  HUB_MAX_TEXT_LENGTH,
  VALID_AGENT_SOURCES,
  VALID_MESSAGE_KINDS,
  VALID_TASK_AGENTS,
  type HubAgentSource,
  type HubMessage,
  type HubMessageInput,
  type HubMessageKind,
  type HubPeer,
  type HubTaskInput,
  type HubTaskRequest,
  type HubTaskStatus,
  type HubTaskTargetAgent
} from "./hub-types";

const MAX_BODY_BYTES = 64 * 1024;
const PEER_STALE_MS = 45_000;
const PRUNE_INTERVAL_MS = 15_000;
const SSE_PING_MS = 20_000;

interface SseClient {
  id: string;
  peerId: string | null;
  res: http.ServerResponse;
}

export interface HubServerOptions {
  roomName: string;
  roomKey: string;
  password?: string | null;
  host?: string;
  port?: number;
  allowFallbackPort?: boolean;
  initialMessages?: HubMessage[];
  onMessagesChange?: (messages: HubMessage[]) => void;
  onPeersChange?: (peers: HubPeer[]) => void;
  onTasksChange?: (tasks: HubTaskRequest[]) => void;
  onIncomingMessage?: (message: HubMessage) => void;
  onTaskEvent?: (task: HubTaskRequest) => void;
}

function sanitizeKind(raw: unknown): HubMessageKind {
  return typeof raw === "string" && (VALID_MESSAGE_KINDS as readonly string[]).includes(raw)
    ? (raw as HubMessageKind)
    : "chat";
}

function sanitizeAgent(raw: unknown): HubAgentSource {
  return typeof raw === "string" && (VALID_AGENT_SOURCES as readonly string[]).includes(raw)
    ? (raw as HubAgentSource)
    : "human";
}

function sanitizeTaskAgent(raw: unknown): HubTaskTargetAgent | null {
  return typeof raw === "string" && (VALID_TASK_AGENTS as readonly string[]).includes(raw)
    ? (raw as HubTaskTargetAgent)
    : null;
}

const VALID_TASK_STATUSES: readonly HubTaskStatus[] = [
  "pending",
  "approved",
  "running",
  "completed",
  "rejected",
  "failed"
];

function sanitizeTaskStatus(raw: unknown): HubTaskStatus | null {
  return typeof raw === "string" && (VALID_TASK_STATUSES as readonly string[]).includes(raw)
    ? (raw as HubTaskStatus)
    : null;
}

function sanitizeAvailableClis(raw: unknown): HubTaskTargetAgent[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .map((item) => sanitizeTaskAgent(item))
    .filter((item): item is HubTaskTargetAgent => item !== null);
  return [...new Set(list)];
}

function sanitizeString(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function sanitizeFiles(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const files = raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, 180))
    .filter(Boolean)
    .slice(0, HUB_MAX_FILES);
  return files.length > 0 ? files : undefined;
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Payload too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function writeJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store"
  });
  res.end(payload);
}

export class HubServer {
  private server: http.Server | null = null;
  private sseClients = new Map<string, SseClient>();
  private peers = new Map<string, HubPeer>();
  private messages: HubMessage[] = [];
  private tasks: HubTaskRequest[] = [];
  private roomName: string;
  private authToken: string;
  private encKey: Buffer;
  private passwordRecord: PasswordHashRecord | null = null;
  private host: string;
  private requestedPort: number;
  private allowFallbackPort: boolean;
  private boundPort = 0;
  private pruneTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private onMessagesChange?: (messages: HubMessage[]) => void;
  private onPeersChange?: (peers: HubPeer[]) => void;
  private onTasksChange?: (tasks: HubTaskRequest[]) => void;
  private onIncomingMessage?: (message: HubMessage) => void;
  private onTaskEvent?: (task: HubTaskRequest) => void;

  constructor(options: HubServerOptions) {
    this.roomName = options.roomName.trim() || "Orchestrator Hub";
    const keys = deriveHubKeys(options.roomKey);
    this.authToken = keys.authToken;
    this.encKey = keys.encKey;
    const initialPw = options.password?.trim() ?? "";
    this.passwordRecord = initialPw ? hashRoomPassword(initialPw) : null;
    this.host = options.host ?? "0.0.0.0";
    this.requestedPort = options.port ?? HUB_DEFAULT_PORT;
    this.allowFallbackPort = Boolean(options.allowFallbackPort);
    this.messages = (options.initialMessages ?? []).slice(-HUB_MAX_MESSAGES);
    this.onMessagesChange = options.onMessagesChange;
    this.onPeersChange = options.onPeersChange;
    this.onTasksChange = options.onTasksChange;
    this.onIncomingMessage = options.onIncomingMessage;
    this.onTaskEvent = options.onTaskEvent;
  }

  async start(): Promise<number> {
    if (this.server) return this.boundPort;

    const tryListen = (port: number) =>
      new Promise<number>((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRequest(req, res);
        });
        srv.once("error", (err) => {
          srv.close();
          reject(err);
        });
        srv.listen(port, this.host, () => {
          this.server = srv;
          const addr = srv.address();
          const actual = typeof addr === "object" && addr ? addr.port : port;
          this.boundPort = actual;
          resolve(actual);
        });
      });

    try {
      await tryListen(this.requestedPort);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (this.allowFallbackPort && (code === "EADDRINUSE" || code === "EACCES")) {
        await tryListen(0);
      } else {
        throw err;
      }
    }

    this.pruneTimer = setInterval(() => this.pruneStalePeers(), PRUNE_INTERVAL_MS);
    this.pruneTimer.unref?.();
    this.pingTimer = setInterval(() => this.pingSseClients(), SSE_PING_MS);
    this.pingTimer.unref?.();
    return this.boundPort;
  }

  async stop(): Promise<void> {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const client of this.sseClients.values()) {
      try { client.res.end(); } catch { /* ignore */ }
    }
    this.sseClients.clear();

    const srv = this.server;
    this.server = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  getPort(): number {
    return this.boundPort;
  }

  getRoomName(): string {
    return this.roomName;
  }

  getPeers(): HubPeer[] {
    return [...this.peers.values()].sort((a, b) => {
      if (a.role !== b.role) return a.role === "host" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  getMessages(options: { since?: string; limit?: number } = {}): HubMessage[] {
    let slice = this.messages;
    if (options.since) {
      const idx = slice.findIndex((m) => m.id === options.since);
      if (idx >= 0) slice = slice.slice(idx + 1);
    }
    if (options.limit && options.limit > 0) {
      slice = slice.slice(-options.limit);
    }
    return [...slice];
  }

  registerLocalPeer(peer: { peerId: string; name: string; platform: string; agents?: string[]; availableClis?: HubTaskTargetAgent[] }): void {
    this.upsertPeer({
      peerId: peer.peerId,
      name: peer.name,
      platform: peer.platform,
      role: "host",
      agents: peer.agents ?? [],
      availableClis: peer.availableClis ?? this.peers.get(peer.peerId)?.availableClis ?? [],
      lastBranch: this.peers.get(peer.peerId)?.lastBranch ?? null,
      lastStatus: this.peers.get(peer.peerId)?.lastStatus ?? null,
      lastSeenAt: new Date().toISOString()
    });
  }

  hasPassword(): boolean {
    return this.passwordRecord !== null;
  }

  setPassword(password: string | null): void {
    const trimmed = password?.trim() ?? "";
    this.passwordRecord = trimmed ? hashRoomPassword(trimmed) : null;
    this.broadcastEncrypted("meta", { hasPassword: this.hasPassword() });
  }

  getTasks(): HubTaskRequest[] {
    return [...this.tasks];
  }

  createLocalTask(
    sender: { peerId: string; name: string; platform: string },
    input: HubTaskInput
  ): HubTaskRequest {
    return this.createAndStoreTask(sender, input);
  }

  updateLocalTaskStatus(
    actorPeerId: string,
    taskId: string,
    patch: { status: HubTaskStatus; autoApproved?: boolean; outputSummary?: string; errorMessage?: string }
  ): HubTaskRequest {
    return this.applyTaskStatusUpdate(actorPeerId, taskId, patch);
  }

  addLocalMessage(
    sender: { peerId: string; name: string; platform: string },
    input: HubMessageInput
  ): HubMessage {
    const message = this.createAndStoreMessage(sender, input, "host");
    return message;
  }

  clearMessages(): void {
    this.messages = [];
    this.onMessagesChange?.([]);
    this.broadcastEncrypted("cleared", { ok: true });
  }

  rotateRoomKey(newRoomKey: string): void {
    const keys = deriveHubKeys(newRoomKey);
    this.authToken = keys.authToken;
    this.encKey = keys.encKey;
    for (const client of this.sseClients.values()) {
      try { client.res.end(); } catch { /* ignore */ }
    }
    this.sseClients.clear();
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    const parsedUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/v1/health") {
      writeJson(res, 200, { ok: true, app: "orchestrator-hub", version: 1 });
      return;
    }

    const headerAuth = req.headers["x-hub-auth"];
    const providedAuth = Array.isArray(headerAuth)
      ? headerAuth[0]
      : headerAuth || parsedUrl.searchParams.get("auth") || undefined;

    if (!verifyAuthToken(providedAuth, this.authToken)) {
      writeJson(res, 401, { error: "Invalid or missing room key." });
      return;
    }

    try {
      if (method === "POST" && pathname === "/v1/join") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{
          peerId?: unknown;
          name?: unknown;
          platform?: unknown;
          agents?: unknown;
          availableClis?: unknown;
          password?: unknown;
        }>(body, this.encKey);

        if (this.passwordRecord) {
          const suppliedPw = typeof payload.password === "string" ? payload.password : "";
          if (!suppliedPw) {
            writeJson(res, 403, { code: "PASSWORD_REQUIRED", error: "This room requires a password." });
            return;
          }
          if (!verifyRoomPassword(suppliedPw, this.passwordRecord)) {
            writeJson(res, 403, { code: "INVALID_PASSWORD", error: "Incorrect room password." });
            return;
          }
        }

        const peerId = sanitizeString(payload.peerId, 128);
        const name = sanitizeString(payload.name, 64);
        const platform = sanitizeString(payload.platform, 32) ?? "unknown";
        if (!peerId || !name) {
          writeJson(res, 400, { error: "peerId and name are required." });
          return;
        }
        const agents = Array.isArray(payload.agents)
          ? payload.agents.filter((a): a is string => typeof a === "string").slice(0, 8)
          : [];
        const availableClis = sanitizeAvailableClis(payload.availableClis);
        const existing = this.peers.get(peerId);
        this.upsertPeer({
          peerId,
          name,
          platform,
          role: existing?.role === "host" ? "host" : "client",
          agents: agents.length > 0 ? agents : existing?.agents ?? [],
          availableClis: availableClis ?? existing?.availableClis ?? [],
          lastBranch: existing?.lastBranch ?? null,
          lastStatus: existing?.lastStatus ?? null,
          lastSeenAt: new Date().toISOString()
        });

        writeJson(
          res,
          200,
          encryptEnvelope(
            {
              roomName: this.roomName,
              hasPassword: this.hasPassword(),
              peers: this.getPeers(),
              messages: this.getMessages({ limit: 150 }),
              tasks: this.getTasks()
            },
            this.encKey
          )
        );
        return;
      }

      if (method === "POST" && pathname === "/v1/heartbeat") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{
          peerId?: unknown;
          name?: unknown;
          platform?: unknown;
          agents?: unknown;
          availableClis?: unknown;
          lastBranch?: unknown;
          lastStatus?: unknown;
        }>(body, this.encKey);
        const peerId = sanitizeString(payload.peerId, 128);
        if (!peerId) {
          writeJson(res, 400, { error: "peerId is required." });
          return;
        }
        const existing = this.peers.get(peerId);
        const nextAgents = Array.isArray(payload.agents)
          ? payload.agents.filter((a): a is string => typeof a === "string").slice(0, 8)
          : existing?.agents ?? [];
        const nextClis = sanitizeAvailableClis(payload.availableClis) ?? existing?.availableClis ?? [];
        const nextName = sanitizeString(payload.name, 64) ?? existing?.name ?? "Peer";
        const nextPlatform = sanitizeString(payload.platform, 32) ?? existing?.platform ?? "unknown";
        const nextBranch = sanitizeString(payload.lastBranch, 120) ?? existing?.lastBranch ?? null;
        const nextStatus = sanitizeString(payload.lastStatus, 64) ?? existing?.lastStatus ?? null;

        const changed =
          !existing ||
          existing.name !== nextName ||
          existing.lastBranch !== nextBranch ||
          existing.lastStatus !== nextStatus ||
          existing.agents.join(",") !== nextAgents.join(",") ||
          (existing.availableClis ?? []).join(",") !== nextClis.join(",");

        this.peers.set(peerId, {
          peerId,
          name: nextName,
          platform: nextPlatform,
          role: existing?.role === "host" ? "host" : "client",
          agents: nextAgents,
          availableClis: nextClis,
          lastBranch: nextBranch,
          lastStatus: nextStatus,
          lastSeenAt: new Date().toISOString()
        });
        if (changed) {
          this.onPeersChange?.(this.getPeers());
          this.broadcastEncrypted("peers", { peers: this.getPeers() });
        }
        writeJson(res, 200, { ok: true });
        return;
      }

      if (method === "POST" && pathname === "/v1/leave") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{ peerId?: unknown }>(body, this.encKey);
        const peerId = sanitizeString(payload.peerId, 128);
        if (peerId && this.peers.get(peerId)?.role !== "host") {
          this.removePeer(peerId);
        }
        writeJson(res, 200, { ok: true });
        return;
      }

      if (method === "GET" && pathname === "/v1/messages") {
        const since = parsedUrl.searchParams.get("since") ?? undefined;
        const limitRaw = Number(parsedUrl.searchParams.get("limit") ?? "0");
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, HUB_MAX_MESSAGES) : 150;
        writeJson(
          res,
          200,
          encryptEnvelope(
            {
              roomName: this.roomName,
              hasPassword: this.hasPassword(),
              peers: this.getPeers(),
              messages: this.getMessages({ since, limit }),
              tasks: this.getTasks()
            },
            this.encKey
          )
        );
        return;
      }

      if (method === "POST" && pathname === "/v1/messages") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{
          senderId?: unknown;
          senderName?: unknown;
          platform?: unknown;
          text?: unknown;
          kind?: unknown;
          agent?: unknown;
          agentLabel?: unknown;
          branch?: unknown;
          repo?: unknown;
          files?: unknown;
          channel?: unknown;
        }>(body, this.encKey);

        const text = sanitizeString(payload.text, HUB_MAX_TEXT_LENGTH);
        if (!text) {
          writeJson(res, 400, { error: "Message text is required." });
          return;
        }
        const senderId = sanitizeString(payload.senderId, 128) ?? "remote";
        const senderName = sanitizeString(payload.senderName, 64) ?? "Peer";
        const platform = sanitizeString(payload.platform, 32) ?? "unknown";

        const message = this.createAndStoreMessage(
          { peerId: senderId, name: senderName, platform },
          {
            text,
            kind: sanitizeKind(payload.kind),
            agent: sanitizeAgent(payload.agent),
            agentLabel: sanitizeString(payload.agentLabel, 40),
            branch: sanitizeString(payload.branch, 120),
            repo: sanitizeString(payload.repo, 80),
            files: sanitizeFiles(payload.files),
            channel: sanitizeString(payload.channel, 48)
          },
          this.peers.get(senderId)?.role === "host" ? "host" : "client"
        );
        writeJson(res, 200, encryptEnvelope({ message }, this.encKey));
        return;
      }

      if (method === "DELETE" && pathname === "/v1/messages") {
        this.clearMessages();
        writeJson(res, 200, { ok: true });
        return;
      }

      if (method === "POST" && pathname === "/v1/tasks") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{
          fromPeerId?: unknown;
          fromPeerName?: unknown;
          platform?: unknown;
          toPeerId?: unknown;
          targetAgent?: unknown;
          prompt?: unknown;
          branch?: unknown;
        }>(body, this.encKey);

        const fromPeerId = sanitizeString(payload.fromPeerId, 128);
        const fromPeerName = sanitizeString(payload.fromPeerName, 64) ?? "Peer";
        const platform = sanitizeString(payload.platform, 32) ?? "unknown";
        const toPeerId = sanitizeString(payload.toPeerId, 128);
        const targetAgent = sanitizeTaskAgent(payload.targetAgent);
        const prompt = sanitizeString(payload.prompt, HUB_MAX_TEXT_LENGTH);
        if (!fromPeerId || !toPeerId || !targetAgent || !prompt) {
          writeJson(res, 400, { error: "fromPeerId, toPeerId, targetAgent, and prompt are required." });
          return;
        }
        const task = this.createAndStoreTask(
          { peerId: fromPeerId, name: fromPeerName, platform },
          {
            toPeerId,
            targetAgent,
            prompt,
            branch: sanitizeString(payload.branch, 120)
          }
        );
        writeJson(res, 200, encryptEnvelope({ task }, this.encKey));
        return;
      }

      if (method === "POST" && pathname === "/v1/tasks/status") {
        const body = await readJsonBody(req);
        const payload = decryptEnvelope<{
          taskId?: unknown;
          actorPeerId?: unknown;
          status?: unknown;
          autoApproved?: unknown;
          outputSummary?: unknown;
          errorMessage?: unknown;
        }>(body, this.encKey);

        const taskId = sanitizeString(payload.taskId, 128);
        const actorPeerId = sanitizeString(payload.actorPeerId, 128);
        const status = sanitizeTaskStatus(payload.status);
        if (!taskId || !actorPeerId || !status) {
          writeJson(res, 400, { error: "taskId, actorPeerId, and valid status are required." });
          return;
        }
        const existing = this.tasks.find((t) => t.id === taskId);
        if (!existing) {
          writeJson(res, 404, { error: "Task not found." });
          return;
        }
        // Only the receiving peer can approve, run, complete, reject, or fail a delegated task.
        if (existing.toPeerId !== actorPeerId) {
          writeJson(res, 403, { error: "Only the target peer can update this task status." });
          return;
        }
        const updated = this.applyTaskStatusUpdate(actorPeerId, taskId, {
          status,
          autoApproved: typeof payload.autoApproved === "boolean" ? payload.autoApproved : undefined,
          outputSummary: sanitizeString(payload.outputSummary, 1600),
          errorMessage: sanitizeString(payload.errorMessage, 400)
        });
        writeJson(res, 200, encryptEnvelope({ task: updated }, this.encKey));
        return;
      }

      if (method === "GET" && pathname === "/v1/events") {
        const peerId = parsedUrl.searchParams.get("peerId");
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive"
        });
        res.write(": connected\n\n");
        const clientId = crypto.randomUUID();
        this.sseClients.set(clientId, { id: clientId, peerId, res });
        req.on("close", () => {
          this.sseClients.delete(clientId);
        });
        return;
      }

      writeJson(res, 404, { error: "Not found." });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bad request.";
      writeJson(res, 400, { error: msg });
    }
  }

  private createAndStoreMessage(
    sender: { peerId: string; name: string; platform: string },
    input: HubMessageInput,
    role: "host" | "client"
  ): HubMessage {
    const text = input.text.trim().slice(0, HUB_MAX_TEXT_LENGTH);
    if (!text) {
      throw new Error("Message text is required.");
    }
    const kind = sanitizeKind(input.kind);
    const agent = sanitizeAgent(input.agent);
    const message: HubMessage = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      senderId: sender.peerId,
      senderName: sender.name.trim().slice(0, 64) || "Peer",
      platform: sender.platform.trim().slice(0, 32) || "unknown",
      agent,
      kind,
      text
    };
    const agentLabel = sanitizeString(input.agentLabel, 40);
    const branch = sanitizeString(input.branch, 120);
    const repo = sanitizeString(input.repo, 80);
    const files = sanitizeFiles(input.files);
    const channel = sanitizeString(input.channel, 48);
    if (agentLabel) message.agentLabel = agentLabel;
    if (branch) message.branch = branch;
    if (repo) message.repo = repo;
    if (files) message.files = files;
    if (channel) message.channel = channel;

    this.messages.push(message);
    if (this.messages.length > HUB_MAX_MESSAGES) {
      this.messages = this.messages.slice(-HUB_MAX_MESSAGES);
    }

    const existingPeer = this.peers.get(sender.peerId);
    const agents = new Set(existingPeer?.agents ?? []);
    if (agent !== "human") agents.add(agent);
    this.peers.set(sender.peerId, {
      peerId: sender.peerId,
      name: message.senderName,
      platform: message.platform,
      role: existingPeer?.role ?? role,
      agents: [...agents].slice(0, 8),
      availableClis: existingPeer?.availableClis ?? [],
      lastBranch: branch ?? existingPeer?.lastBranch ?? null,
      lastStatus: kind !== "chat" ? kind : existingPeer?.lastStatus ?? null,
      lastSeenAt: message.timestamp
    });

    this.onMessagesChange?.([...this.messages]);
    this.onPeersChange?.(this.getPeers());
    this.onIncomingMessage?.(message);
    this.broadcastEncrypted("message", { message, peers: this.getPeers() });
    return message;
  }

  private createAndStoreTask(
    sender: { peerId: string; name: string; platform: string },
    input: HubTaskInput
  ): HubTaskRequest {
    const prompt = input.prompt.trim().slice(0, HUB_MAX_TEXT_LENGTH);
    if (!prompt) throw new Error("Task prompt is required.");
    if (input.toPeerId === sender.peerId) {
      throw new Error("Choose another teammate to delegate a task.");
    }
    const targetPeer = this.peers.get(input.toPeerId);
    if (!targetPeer) {
      throw new Error("Target peer is no longer online.");
    }
    const targetAgent = sanitizeTaskAgent(input.targetAgent);
    if (!targetAgent) {
      throw new Error("Unsupported target agent.");
    }

    const now = new Date().toISOString();
    const task: HubTaskRequest = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      fromPeerId: sender.peerId,
      fromPeerName: sender.name.trim().slice(0, 64) || "Peer",
      toPeerId: targetPeer.peerId,
      toPeerName: targetPeer.name,
      targetAgent,
      prompt,
      branch: sanitizeString(input.branch, 120),
      status: "pending"
    };

    this.tasks.push(task);
    if (this.tasks.length > HUB_MAX_TASKS) {
      this.tasks = this.tasks.slice(-HUB_MAX_TASKS);
    }

    this.onTasksChange?.([...this.tasks]);
    this.onTaskEvent?.(task);
    this.broadcastEncrypted("task", { task, tasks: this.getTasks() });

    const snippet = prompt.length > 140 ? `${prompt.slice(0, 137)}...` : prompt;
    this.createAndStoreMessage(
      sender,
      {
        text: `Requested ${targetAgent} task for ${targetPeer.name}: ${snippet}`,
        kind: "handoff",
        agent: "human",
        branch: task.branch
      },
      this.peers.get(sender.peerId)?.role === "host" ? "host" : "client"
    );

    return task;
  }

  private applyTaskStatusUpdate(
    actorPeerId: string,
    taskId: string,
    patch: { status: HubTaskStatus; autoApproved?: boolean; outputSummary?: string; errorMessage?: string }
  ): HubTaskRequest {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) throw new Error("Task not found.");
    const current = this.tasks[idx];
    if (current.toPeerId !== actorPeerId) {
      throw new Error("Only the target peer can update this task status.");
    }

    const updated: HubTaskRequest = {
      ...current,
      status: patch.status,
      updatedAt: new Date().toISOString(),
      ...(patch.autoApproved !== undefined ? { autoApproved: patch.autoApproved } : {}),
      ...(patch.outputSummary !== undefined ? { outputSummary: patch.outputSummary } : {}),
      ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {})
    };
    this.tasks[idx] = updated;

    this.onTasksChange?.([...this.tasks]);
    this.onTaskEvent?.(updated);
    this.broadcastEncrypted("task", { task: updated, tasks: this.getTasks() });

    const actor = this.peers.get(actorPeerId);
    const senderInfo = {
      peerId: actorPeerId,
      name: actor?.name ?? updated.toPeerName,
      platform: actor?.platform ?? "unknown"
    };
    const role = actor?.role ?? "client";

    if (patch.status === "completed") {
      const summary = patch.outputSummary?.trim();
      const short = summary && summary.length > 180 ? `${summary.slice(0, 177)}...` : summary;
      this.createAndStoreMessage(
        senderInfo,
        {
          text: short
            ? `Completed task from ${updated.fromPeerName}: ${short}`
            : `Completed task from ${updated.fromPeerName}.`,
          kind: "done",
          agent: updated.targetAgent,
          branch: updated.branch
        },
        role
      );
    } else if (patch.status === "rejected") {
      this.createAndStoreMessage(
        senderInfo,
        {
          text: `Rejected delegated ${updated.targetAgent} task from ${updated.fromPeerName}.`,
          kind: "status",
          agent: "human",
          branch: updated.branch
        },
        role
      );
    } else if (patch.status === "failed") {
      this.createAndStoreMessage(
        senderInfo,
        {
          text: `Delegated ${updated.targetAgent} task failed: ${patch.errorMessage ?? "unknown error"}`,
          kind: "blocked",
          agent: updated.targetAgent,
          branch: updated.branch
        },
        role
      );
    }

    return updated;
  }

  private upsertPeer(peer: HubPeer): void {
    this.peers.set(peer.peerId, peer);
    const list = this.getPeers();
    this.onPeersChange?.(list);
    this.broadcastEncrypted("peers", { peers: list });
  }

  private removePeer(peerId: string): void {
    if (!this.peers.delete(peerId)) return;
    const list = this.getPeers();
    this.onPeersChange?.(list);
    this.broadcastEncrypted("peers", { peers: list });
  }

  private pruneStalePeers(): void {
    const cutoff = Date.now() - PEER_STALE_MS;
    let changed = false;
    for (const [id, peer] of this.peers.entries()) {
      if (peer.role === "host") continue;
      if (new Date(peer.lastSeenAt).getTime() < cutoff) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) {
      const list = this.getPeers();
      this.onPeersChange?.(list);
      this.broadcastEncrypted("peers", { peers: list });
    }
  }

  private pingSseClients(): void {
    for (const [id, client] of this.sseClients.entries()) {
      try {
        client.res.write(": ping\n\n");
      } catch {
        this.sseClients.delete(id);
      }
    }
  }

  private broadcastEncrypted(event: string, payload: unknown): void {
    if (this.sseClients.size === 0) return;
    const data = JSON.stringify(encryptEnvelope(payload, this.encKey));
    const frame = `event: ${event}\ndata: ${data}\n\n`;
    for (const [id, client] of this.sseClients.entries()) {
      try {
        client.res.write(frame);
      } catch {
        this.sseClients.delete(id);
      }
    }
  }
}
