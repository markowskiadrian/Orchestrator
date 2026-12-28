import type { HubMessage, HubPeer } from "./hub-types";

export interface BridgeApiClient {
  getStatus: () => Promise<{
    connected: boolean;
    mode: string;
    status: string;
    roomName: string;
    peerName: string;
    peers: HubPeer[];
  }>;
  getMessages: (query: {
    limit?: number;
    since?: string;
    agent?: string;
    branch?: string;
    channel?: string;
  }) => Promise<{ connected: boolean; roomName: string; messages: HubMessage[] }>;
  postMessage: (input: {
    text: string;
    kind?: string;
    agent?: string;
    agentLabel?: string;
    branch?: string;
    repo?: string;
    files?: string[];
    channel?: string;
  }) => Promise<{ ok: boolean; message?: HubMessage; error?: string }>;
  getPeers: () => Promise<{ connected: boolean; peers: HubPeer[] }>;
}

export interface GitContext {
  branch?: string;
  repo?: string;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: "hub_read_messages",
    description: "Read recent coordination messages from teammates and their AI agents in the local Orchestrator Agent Hub room.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max messages to return (default 20, max 100)." },
        since_id: { type: "string", description: "Return only messages after this message ID." },
        branch: { type: "string", description: "Filter by git branch name." },
        agent: { type: "string", description: "Filter by agent source (codex, claude, antigravity, cursor, chatgpt, human)." },
        channel: { type: "string", description: "Optional channel filter." }
      }
    }
  },
  {
    name: "hub_post_message",
    description: "Send a short status update or handoff message to teammates and their agents in the Orchestrator Agent Hub room.",
    inputSchema: {
      type: "object",
      required: ["message"],
      properties: {
        message: { type: "string", description: "Short, clear update (1 sentence preferred)." },
        kind: {
          type: "string",
          enum: ["chat", "started", "done", "blocked", "handoff", "status"],
          description: "Type of update (default: status)."
        },
        agent: {
          type: "string",
          enum: ["codex", "antigravity", "claude", "cursor", "chatgpt", "custom", "human"],
          description: "Source agent name."
        },
        agent_label: { type: "string", description: "Optional custom label when agent is custom." },
        branch: { type: "string", description: "Git branch (auto-detected if omitted)." },
        repo: { type: "string", description: "Repository name (auto-detected if omitted)." },
        files: {
          type: "array",
          items: { type: "string" },
          description: "List of relative file paths involved."
        },
        channel: { type: "string", description: "Optional channel tag." }
      }
    }
  },
  {
    name: "hub_list_peers",
    description: "List teammates currently connected to the local Agent Hub room along with their OS, active agents, and latest branch.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "hub_announce_task",
    description: "Announce the task you are starting and immediately return recent teammate messages touching the same branch or overlapping files.",
    inputSchema: {
      type: "object",
      required: ["summary"],
      properties: {
        summary: { type: "string", description: "One-line summary of the task you are starting." },
        agent: {
          type: "string",
          enum: ["codex", "antigravity", "claude", "cursor", "chatgpt", "custom"],
          description: "Source agent name."
        },
        branch: { type: "string", description: "Git branch (auto-detected if omitted)." },
        repo: { type: "string", description: "Repository name (auto-detected if omitted)." },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Files you expect to modify."
        }
      }
    }
  }
];

function toolText(text: string, isError = false) {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {})
  };
}

function formatMessageLine(msg: HubMessage): string {
  const time = msg.timestamp.slice(11, 16);
  const tag = msg.agentLabel || msg.agent;
  const branch = msg.branch ? ` [${msg.branch}]` : "";
  const files = msg.files && msg.files.length > 0 ? ` (${msg.files.join(", ")})` : "";
  return `[${time}] ${msg.senderName} (${tag}, ${msg.kind})${branch}: ${msg.text}${files}`;
}

export async function handleMcpRequest(
  req: JsonRpcRequest,
  client: BridgeApiClient,
  detectGit: () => GitContext = () => ({})
): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  const method = req.method ?? "";
  const params = req.params ?? {};

  if (method.startsWith("notifications/")) {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: {
          tools: {},
          resources: {}
        },
        serverInfo: {
          name: "orchestrator-agent-hub",
          version: "0.2.0"
        }
      }
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (method === "resources/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resources: [
          {
            uri: "hub://messages/recent",
            name: "Recent Agent Hub messages",
            mimeType: "text/plain"
          }
        ]
      }
    };
  }

  if (method === "resources/read") {
    try {
      const data = await client.getMessages({ limit: 30 });
      const text = data.connected
        ? data.messages.map(formatMessageLine).join("\n") || "No messages yet."
        : "Not connected to an Agent Hub room. Open Orchestrator and host or join a room.";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          contents: [{ uri: String(params.uri ?? "hub://messages/recent"), mimeType: "text/plain", text }]
        }
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
      };
    }
  }

  if (method === "tools/call") {
    const toolName = String(params.name ?? "");
    const args = (params.arguments && typeof params.arguments === "object"
      ? params.arguments
      : {}) as Record<string, unknown>;

    try {
      if (toolName === "hub_read_messages") {
        const limitRaw = typeof args.limit === "number" ? args.limit : 20;
        const limit = Math.max(1, Math.min(100, Math.round(limitRaw)));
        const data = await client.getMessages({
          limit,
          since: typeof args.since_id === "string" ? args.since_id : undefined,
          branch: typeof args.branch === "string" ? args.branch : undefined,
          agent: typeof args.agent === "string" ? args.agent : undefined,
          channel: typeof args.channel === "string" ? args.channel : undefined
        });
        if (!data.connected) {
          return {
            jsonrpc: "2.0",
            id,
            result: toolText("Not connected to an Agent Hub room. Open Orchestrator -> Agent Hub to host or join a LAN room.", true)
          };
        }
        const body = data.messages.length > 0
          ? data.messages.map(formatMessageLine).join("\n")
          : `Room "${data.roomName}" is connected, no messages yet.`;
        return { jsonrpc: "2.0", id, result: toolText(body) };
      }

      if (toolName === "hub_list_peers") {
        const data = await client.getPeers();
        if (!data.connected) {
          return {
            jsonrpc: "2.0",
            id,
            result: toolText("Not connected to an Agent Hub room.", true)
          };
        }
        const lines = data.peers.map((p) => {
          const branch = p.lastBranch ? ` branch=${p.lastBranch}` : "";
          const agents = p.agents.length > 0 ? ` agents=[${p.agents.join(", ")}]` : "";
          return `- ${p.name} (${p.platform}, ${p.role})${agents}${branch}`;
        });
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(lines.length > 0 ? lines.join("\n") : "No peers online.")
        };
      }

      if (toolName === "hub_post_message") {
        const text = typeof args.message === "string" ? args.message.trim() : "";
        if (!text) {
          return { jsonrpc: "2.0", id, result: toolText("Argument 'message' is required.", true) };
        }
        const git = detectGit();
        const files = Array.isArray(args.files)
          ? args.files.filter((f): f is string => typeof f === "string")
          : undefined;
        const posted = await client.postMessage({
          text,
          kind: typeof args.kind === "string" ? args.kind : "status",
          agent: typeof args.agent === "string" ? args.agent : "custom",
          agentLabel: typeof args.agent_label === "string" ? args.agent_label : undefined,
          branch: typeof args.branch === "string" ? args.branch : git.branch,
          repo: typeof args.repo === "string" ? args.repo : git.repo,
          files,
          channel: typeof args.channel === "string" ? args.channel : undefined
        });
        if (!posted.ok) {
          return { jsonrpc: "2.0", id, result: toolText(posted.error ?? "Failed to post message.", true) };
        }
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(`Sent: ${posted.message ? formatMessageLine(posted.message) : text}`)
        };
      }

      if (toolName === "hub_announce_task") {
        const summary = typeof args.summary === "string" ? args.summary.trim() : "";
        if (!summary) {
          return { jsonrpc: "2.0", id, result: toolText("Argument 'summary' is required.", true) };
        }
        const git = detectGit();
        const branch = typeof args.branch === "string" ? args.branch : git.branch;
        const repo = typeof args.repo === "string" ? args.repo : git.repo;
        const files = Array.isArray(args.files)
          ? args.files.filter((f): f is string => typeof f === "string" && Boolean(f.trim()))
          : [];

        const recent = await client.getMessages({ limit: 40 });
        if (!recent.connected) {
          return {
            jsonrpc: "2.0",
            id,
            result: toolText("Not connected to an Agent Hub room. Open Orchestrator -> Agent Hub to host or join a LAN room.", true)
          };
        }

        const posted = await client.postMessage({
          text: summary,
          kind: "started",
          agent: typeof args.agent === "string" ? args.agent : "custom",
          branch,
          repo,
          files: files.length > 0 ? files : undefined
        });
        if (!posted.ok) {
          return { jsonrpc: "2.0", id, result: toolText(posted.error ?? "Failed to announce task.", true) };
        }

        const myId = posted.message?.senderId;
        const fileSet = new Set(files.map((f) => f.trim().toLowerCase()));
        const conflicts = recent.messages.filter((msg) => {
          if (myId && msg.senderId === myId) return false;
          const sameBranch = Boolean(branch && msg.branch && msg.branch.toLowerCase() === branch.toLowerCase());
          const overlappingFile =
            fileSet.size > 0 &&
            Array.isArray(msg.files) &&
            msg.files.some((f) => fileSet.has(f.trim().toLowerCase()));
          return sameBranch || overlappingFile;
        });

        const parts = [`Announced: ${posted.message ? formatMessageLine(posted.message) : summary}`];
        if (conflicts.length > 0) {
          parts.push("", "Potential overlaps from teammates:");
          for (const item of conflicts.slice(-8)) {
            parts.push(formatMessageLine(item));
          }
        } else {
          parts.push("No overlapping teammate branch/file updates found.");
        }
        return { jsonrpc: "2.0", id, result: toolText(parts.join("\n")) };
      }

      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${toolName}` } };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: toolText(err instanceof Error ? err.message : String(err), true)
      };
    }
  }

  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}
