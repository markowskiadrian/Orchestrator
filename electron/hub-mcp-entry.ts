import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { handleMcpRequest, type BridgeApiClient, type GitContext, type JsonRpcRequest } from "./core/hub-mcp-protocol";

interface BridgeFile {
  port: number;
  token: string;
}

function getDefaultBridgePath(): string {
  if (process.env.ORCHESTRATOR_HUB_BRIDGE_FILE) {
    return process.env.ORCHESTRATOR_HUB_BRIDGE_FILE;
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Orchestrator", "agent-hub", "bridge.json");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Orchestrator", "agent-hub", "bridge.json");
  }
  const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(configHome, "Orchestrator", "agent-hub", "bridge.json");
}

function readBridgeFile(): BridgeFile {
  const filePath = getDefaultBridgePath();
  if (!fs.existsSync(filePath)) {
    throw new Error("Orchestrator desktop app is not running (bridge.json not found). Open Orchestrator first.");
  }
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<BridgeFile>;
  if (typeof raw.port !== "number" || typeof raw.token !== "string" || !raw.token) {
    throw new Error("Invalid bridge.json file. Restart Orchestrator.");
  }
  return { port: raw.port, token: raw.token };
}

function bridgeRequest<T>(method: string, pathname: string, body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    let config: BridgeFile;
    try {
      config = readBridgeFile();
    } catch (err) {
      reject(err);
      return;
    }

    const serialized = body !== undefined ? JSON.stringify(body) : null;
    const headers: Record<string, string | number> = {
      "X-Bridge-Token": config.token,
      Accept: "application/json"
    };
    if (serialized !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(serialized);
    }

    const req = http.request(
      {
        host: "127.0.0.1",
        port: config.port,
        path: pathname,
        method,
        headers
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: Record<string, unknown> = {};
          try {
            parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            reject(new Error(`Unexpected bridge response (HTTP ${res.statusCode}).`));
            return;
          }
          if ((res.statusCode ?? 500) >= 400) {
            reject(new Error(typeof parsed.error === "string" ? parsed.error : `HTTP ${res.statusCode}`));
            return;
          }
          resolve(parsed as T);
        });
      }
    );

    req.setTimeout(8_000, () => {
      req.destroy(new Error("Local Agent Hub bridge timed out."));
    });
    req.on("error", () => {
      reject(new Error("Could not connect to Orchestrator local bridge. Make sure the app is running."));
    });
    if (serialized !== null) req.write(serialized);
    req.end();
  });
}

function createBridgeClient(): BridgeApiClient {
  return {
    getStatus: () => bridgeRequest("GET", "/bridge/status"),
    getPeers: () => bridgeRequest("GET", "/bridge/peers"),
    getMessages: (query) => {
      const params = new URLSearchParams();
      if (query.limit) params.set("limit", String(query.limit));
      if (query.since) params.set("since", query.since);
      if (query.agent) params.set("agent", query.agent);
      if (query.branch) params.set("branch", query.branch);
      if (query.channel) params.set("channel", query.channel);
      const qs = params.toString();
      return bridgeRequest("GET", `/bridge/messages${qs ? `?${qs}` : ""}`);
    },
    postMessage: (input) => bridgeRequest("POST", "/bridge/messages", input),
    getTasks: () => bridgeRequest("GET", "/bridge/tasks"),
    createTask: (input) => bridgeRequest("POST", "/bridge/tasks", input)
  };
}

function detectGitContext(cwd: string = process.cwd()): GitContext {
  const out: GitContext = {};
  try {
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"]
    }).toString("utf8").trim();
    if (branch && branch !== "HEAD") out.branch = branch;
  } catch {
    // Ignore non-git directories.
  }
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      timeout: 1_000,
      stdio: ["ignore", "pipe", "ignore"]
    }).toString("utf8").trim();
    if (top) out.repo = path.basename(top);
  } catch {
    // Ignore non-git directories.
  }
  return out;
}

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function printHelp(): void {
  const lines = [
    "Orchestrator Agent Hub (MCP server & CLI)",
    "",
    "MCP stdio mode (default when called with no command):",
    "  node mcp-server.cjs",
    "",
    "CLI commands:",
    "  status",
    "  peers",
    "  read [--limit 20] [--branch <name>] [--agent <name>] [--since <id>] [--channel <name>]",
    "  post <text> [--kind chat|started|done|blocked|handoff|status] [--agent codex|antigravity|claude|cursor|chatgpt|custom] [--branch <name>] [--files a,b]",
    "  --help, -h"
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function runCli(command: string, rest: string[]): Promise<void> {
  const client = createBridgeClient();

  if (command === "--help" || command === "-h" || command === "help") {
    printHelp();
    return;
  }

  if (command === "status") {
    const status = await client.getStatus();
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    return;
  }

  if (command === "peers") {
    const data = await client.getPeers();
    if (!data.connected) {
      process.stderr.write("Not connected to an Agent Hub room.\n");
      process.exitCode = 1;
      return;
    }
    for (const p of data.peers) {
      const agents = p.agents.length > 0 ? ` [${p.agents.join(", ")}]` : "";
      const branch = p.lastBranch ? ` (${p.lastBranch})` : "";
      process.stdout.write(`${p.name} - ${p.platform} (${p.role})${agents}${branch}\n`);
    }
    return;
  }

  if (command === "read") {
    const limitRaw = Number(parseFlag(rest, "--limit") ?? "20");
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 20;
    const data = await client.getMessages({
      limit,
      branch: parseFlag(rest, "--branch"),
      agent: parseFlag(rest, "--agent"),
      since: parseFlag(rest, "--since"),
      channel: parseFlag(rest, "--channel")
    });
    if (!data.connected) {
      process.stderr.write("Not connected to an Agent Hub room.\n");
      process.exitCode = 1;
      return;
    }
    if (data.messages.length === 0) {
      process.stdout.write("No messages.\n");
      return;
    }
    for (const m of data.messages) {
      const time = m.timestamp.slice(11, 16);
      const branch = m.branch ? ` [${m.branch}]` : "";
      process.stdout.write(`[${time}] ${m.senderName} (${m.agentLabel || m.agent}, ${m.kind})${branch}: ${m.text}\n`);
    }
    return;
  }

  if (command === "post") {
    const textParts: string[] = [];
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i].startsWith("--")) {
        i += 1;
        continue;
      }
      textParts.push(rest[i]);
    }
    const text = textParts.join(" ").trim();
    if (!text) {
      process.stderr.write("Usage: post <text> [--kind ...] [--agent ...] [--branch ...] [--files a,b]\n");
      process.exitCode = 1;
      return;
    }
    const git = detectGitContext();
    const filesRaw = parseFlag(rest, "--files");
    const files = filesRaw ? filesRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const res = await client.postMessage({
      text,
      kind: parseFlag(rest, "--kind") ?? "status",
      agent: parseFlag(rest, "--agent") ?? "custom",
      agentLabel: parseFlag(rest, "--label"),
      branch: parseFlag(rest, "--branch") ?? git.branch,
      repo: parseFlag(rest, "--repo") ?? git.repo,
      files,
      channel: parseFlag(rest, "--channel")
    });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  process.stderr.write(`Unknown command: ${command}\n`);
  printHelp();
  process.exitCode = 1;
}

function runMcpStdio(): void {
  const client = createBridgeClient();
  let buffer = Buffer.alloc(0);
  let useContentLength = false;

  const writeResponse = (response: unknown) => {
    const json = JSON.stringify(response);
    if (useContentLength) {
      const len = Buffer.byteLength(json, "utf8");
      process.stdout.write(`Content-Length: ${len}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const dispatch = async (rawJson: string) => {
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(rawJson) as JsonRpcRequest;
    } catch {
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const response = await handleMcpRequest(parsed, client, () => detectGitContext());
    if (response) writeResponse(response);
  };

  process.stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length > 0) {
      const headPreview = buffer.subarray(0, 32).toString("utf8");
      if (headPreview.toLowerCase().startsWith("content-length:")) {
        useContentLength = true;
        const headerEnd = buffer.indexOf("\r\n\r\n");
        const altEnd = buffer.indexOf("\n\n");
        const sepIdx = headerEnd !== -1 ? headerEnd : altEnd;
        const sepLen = headerEnd !== -1 ? 4 : 2;
        if (sepIdx === -1) return;

        const headerStr = buffer.subarray(0, sepIdx).toString("utf8");
        const match = /content-length:\s*(\d+)/i.exec(headerStr);
        if (!match) {
          buffer = buffer.subarray(sepIdx + sepLen);
          continue;
        }
        const length = Number(match[1]);
        const bodyStart = sepIdx + sepLen;
        if (buffer.length < bodyStart + length) return;
        const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
        buffer = buffer.subarray(bodyStart + length);
        void dispatch(body);
        continue;
      }

      const newlineIdx = buffer.indexOf("\n");
      if (newlineIdx === -1) return;
      const line = buffer.subarray(0, newlineIdx).toString("utf8").trim();
      buffer = buffer.subarray(newlineIdx + 1);
      if (!line) continue;
      void dispatch(line);
    }
  });

  process.stdin.resume();
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length > 0) {
    try {
      await runCli(argv[0], argv.slice(1));
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    }
    return;
  }
  runMcpStdio();
}

void main();
