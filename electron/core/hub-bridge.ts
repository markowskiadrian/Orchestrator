import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { verifyAuthToken } from "./hub-crypto";
import {
  HUB_DEFAULT_BRIDGE_PORT,
  type HubConnectionStatus,
  type HubMessage,
  type HubMessageInput,
  type HubMode,
  type HubPeer,
  type HubTaskInput,
  type HubTaskRequest
} from "./hub-types";
import { writeFileSecureAtomic } from "./vault";

const MAX_BODY_BYTES = 64 * 1024;

export interface BridgeConfigFile {
  port: number;
  token: string;
  pid: number;
  updatedAt: string;
}

export interface HubBridgeHandlers {
  getStatus: () => {
    connected: boolean;
    mode: HubMode;
    status: HubConnectionStatus;
    roomName: string;
    peerName: string;
    peers: HubPeer[];
  };
  getMessages: (query: {
    limit?: number;
    since?: string;
    agent?: string;
    branch?: string;
    channel?: string;
  }) => HubMessage[];
  postMessage: (input: HubMessageInput) => Promise<{ ok: boolean; message?: HubMessage; error?: string }>;
  getPeers: () => HubPeer[];
  getTasks?: () => HubTaskRequest[];
  createTask?: (input: HubTaskInput) => Promise<{ ok: boolean; task?: HubTaskRequest; error?: string }>;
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

export class HubBridge {
  private server: http.Server | null = null;
  private token: string;
  private port: number | null = null;
  private bridgeFilePath: string;
  private requestedPort: number;
  private handlers: HubBridgeHandlers;

  constructor(bridgeFilePath: string, handlers: HubBridgeHandlers, requestedPort: number = HUB_DEFAULT_BRIDGE_PORT) {
    this.bridgeFilePath = bridgeFilePath;
    this.handlers = handlers;
    this.requestedPort = requestedPort;
    this.token = crypto.randomBytes(32).toString("hex");
  }

  getPort(): number | null {
    return this.port;
  }

  getToken(): string {
    return this.token;
  }

  getBridgeFilePath(): string {
    return this.bridgeFilePath;
  }

  async start(): Promise<number> {
    if (this.server && this.port !== null) return this.port;

    const tryListen = (port: number) =>
      new Promise<number>((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRequest(req, res);
        });
        srv.once("error", (err) => {
          srv.close();
          reject(err);
        });
        srv.listen(port, "127.0.0.1", () => {
          this.server = srv;
          const addr = srv.address();
          const actual = typeof addr === "object" && addr ? addr.port : port;
          resolve(actual);
        });
      });

    let boundPort: number;
    try {
      boundPort = await tryListen(this.requestedPort);
    } catch {
      boundPort = await tryListen(0);
    }

    this.port = boundPort;
    const config: BridgeConfigFile = {
      port: boundPort,
      token: this.token,
      pid: process.pid,
      updatedAt: new Date().toISOString()
    };
    fs.mkdirSync(path.dirname(this.bridgeFilePath), { recursive: true, mode: 0o700 });
    writeFileSecureAtomic(this.bridgeFilePath, JSON.stringify(config, null, 2));
    return boundPort;
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.port = null;

    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    try {
      if (fs.existsSync(this.bridgeFilePath)) {
        const raw = JSON.parse(fs.readFileSync(this.bridgeFilePath, "utf8")) as Partial<BridgeConfigFile>;
        if (!raw.pid || raw.pid === process.pid) {
          fs.unlinkSync(this.bridgeFilePath);
        }
      }
    } catch {
      // Ignore cleanup errors on exit.
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    const headerToken = req.headers["x-bridge-token"];
    const provided = Array.isArray(headerToken) ? headerToken[0] : headerToken;
    if (!verifyAuthToken(provided, this.token)) {
      writeJson(res, 401, { error: "Unauthorized local bridge request." });
      return;
    }

    try {
      if (method === "GET" && pathname === "/bridge/status") {
        writeJson(res, 200, this.handlers.getStatus());
        return;
      }

      if (method === "GET" && pathname === "/bridge/peers") {
        const status = this.handlers.getStatus();
        writeJson(res, 200, { connected: status.connected, peers: this.handlers.getPeers() });
        return;
      }

      if (method === "GET" && pathname === "/bridge/messages") {
        const limitRaw = Number(parsedUrl.searchParams.get("limit") ?? "30");
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 30;
        const since = parsedUrl.searchParams.get("since") ?? undefined;
        const agent = parsedUrl.searchParams.get("agent") ?? undefined;
        const branch = parsedUrl.searchParams.get("branch") ?? undefined;
        const channel = parsedUrl.searchParams.get("channel") ?? undefined;
        const messages = this.handlers.getMessages({ limit, since, agent, branch, channel });
        const status = this.handlers.getStatus();
        writeJson(res, 200, { connected: status.connected, roomName: status.roomName, messages });
        return;
      }

      if (method === "POST" && pathname === "/bridge/messages") {
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) {
          writeJson(res, 400, { error: "Message text is required." });
          return;
        }
        const files = Array.isArray(body.files)
          ? body.files.filter((f): f is string => typeof f === "string")
          : undefined;
        const result = await this.handlers.postMessage({
          text,
          kind: typeof body.kind === "string" ? (body.kind as HubMessageInput["kind"]) : "status",
          agent: typeof body.agent === "string" ? (body.agent as HubMessageInput["agent"]) : "custom",
          agentLabel: typeof body.agentLabel === "string" ? body.agentLabel : undefined,
          branch: typeof body.branch === "string" ? body.branch : undefined,
          repo: typeof body.repo === "string" ? body.repo : undefined,
          files,
          channel: typeof body.channel === "string" ? body.channel : undefined
        });
        if (!result.ok) {
          writeJson(res, 409, { error: result.error ?? "Not connected to an Agent Hub room." });
          return;
        }
        writeJson(res, 200, { ok: true, message: result.message });
        return;
      }

      if (method === "GET" && pathname === "/bridge/tasks") {
        const status = this.handlers.getStatus();
        writeJson(res, 200, { connected: status.connected, tasks: this.handlers.getTasks?.() ?? [] });
        return;
      }

      if (method === "POST" && pathname === "/bridge/tasks") {
        if (!this.handlers.createTask) {
          writeJson(res, 501, { error: "Task delegation is not enabled." });
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const targetRaw = typeof body.toPeer === "string" ? body.toPeer.trim() : "";
        const toPeerIdRaw = typeof body.toPeerId === "string" ? body.toPeerId.trim() : "";
        const peers = this.handlers.getPeers();
        const matched = toPeerIdRaw
          ? peers.find((p) => p.peerId === toPeerIdRaw)
          : peers.find((p) => p.name.toLowerCase() === targetRaw.toLowerCase());
        if (!matched) {
          writeJson(res, 404, { error: `Teammate "${toPeerIdRaw || targetRaw}" is not online.` });
          return;
        }
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const targetAgent = typeof body.targetAgent === "string" ? body.targetAgent : "codex";
        if (!prompt) {
          writeJson(res, 400, { error: "Task prompt is required." });
          return;
        }
        const result = await this.handlers.createTask({
          toPeerId: matched.peerId,
          targetAgent: targetAgent as HubTaskInput["targetAgent"],
          prompt,
          branch: typeof body.branch === "string" ? body.branch : undefined
        });
        if (!result.ok) {
          writeJson(res, 409, { error: result.error ?? "Failed to create task request." });
          return;
        }
        writeJson(res, 200, { ok: true, task: result.task });
        return;
      }

      writeJson(res, 404, { error: "Not found." });
    } catch (err) {
      writeJson(res, 400, { error: err instanceof Error ? err.message : "Bad request." });
    }
  }
}
