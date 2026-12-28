import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubBridge } from "../electron/core/hub-bridge";
import { handleMcpRequest, type BridgeApiClient } from "../electron/core/hub-mcp-protocol";
import type { HubMessage, HubPeer } from "../electron/core/hub-types";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("HubBridge & MCP protocol", () => {
  it("writes protected bridge.json, enforces token auth, and routes MCP tool calls with conflict detection", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-bridge-"));
    tempDirs.push(dir);
    const bridgePath = path.join(dir, "bridge.json");

    const messages: HubMessage[] = [
      {
        id: "m1",
        timestamp: "2026-12-28T17:00:00.000Z",
        senderId: "teammate-1",
        senderName: "Marek",
        platform: "win32",
        agent: "codex",
        kind: "started",
        text: "Changing user schema",
        branch: "feat/auth",
        files: ["src/schema.ts"]
      }
    ];
    const peers: HubPeer[] = [
      {
        peerId: "teammate-1",
        name: "Marek",
        platform: "win32",
        role: "client",
        agents: ["codex"],
        lastBranch: "feat/auth",
        lastStatus: "started",
        lastSeenAt: "2026-12-28T17:00:00.000Z"
      }
    ];

    const bridge = new HubBridge(
      bridgePath,
      {
        getStatus: () => ({
          connected: true,
          mode: "host",
          status: "connected",
          roomName: "LAN Hub",
          peerName: "Adrian",
          peers
        }),
        getMessages: ({ limit = 30 }) => messages.slice(-limit),
        postMessage: async (input) => {
          const created: HubMessage = {
            id: `m${messages.length + 1}`,
            timestamp: new Date().toISOString(),
            senderId: "self-1",
            senderName: "Adrian",
            platform: "darwin",
            agent: input.agent ?? "codex",
            kind: input.kind ?? "status",
            text: input.text,
            branch: input.branch,
            files: input.files
          };
          messages.push(created);
          return { ok: true, message: created };
        },
        getPeers: () => peers
      },
      0
    );

    const port = await bridge.start();
    expect(fs.existsSync(bridgePath)).toBe(true);
    const saved = JSON.parse(fs.readFileSync(bridgePath, "utf8")) as { port: number; token: string };
    expect(saved.port).toBe(port);

    // Reject missing token.
    const unauthStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path: "/bridge/status", method: "GET" }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    expect(unauthStatus).toBe(401);

    const client: BridgeApiClient = {
      getStatus: async () => ({
        connected: true,
        mode: "host",
        status: "connected",
        roomName: "LAN Hub",
        peerName: "Adrian",
        peers
      }),
      getMessages: async () => ({ connected: true, roomName: "LAN Hub", messages }),
      getPeers: async () => ({ connected: true, peers }),
      postMessage: async (input) => {
        const created: HubMessage = {
          id: `m${messages.length + 1}`,
          timestamp: new Date().toISOString(),
          senderId: "self-1",
          senderName: "Adrian",
          platform: "darwin",
          agent: "codex",
          kind: "started",
          text: input.text,
          branch: input.branch,
          files: input.files
        };
        messages.push(created);
        return { ok: true, message: created };
      },
      createTask: async (input) => ({
        ok: true,
        task: {
          id: "t-1",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          fromPeerId: "self-1",
          fromPeerName: "Adrian",
          toPeerId: "teammate-1",
          toPeerName: input.toPeer,
          targetAgent: input.targetAgent as "codex" | "claude" | "antigravity",
          prompt: input.prompt,
          branch: input.branch,
          status: "pending"
        }
      })
    };

    const init = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, client);
    expect(init?.id).toBe(1);
    expect((init?.result as { serverInfo?: { name: string } })?.serverInfo?.name).toBe("orchestrator-agent-hub");

    const tools = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, client);
    const toolNames = ((tools?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
    expect(toolNames).toContain("hub_announce_task");
    expect(toolNames).toContain("hub_read_messages");

    const announce = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "hub_announce_task",
          arguments: {
            summary: "Adding OAuth guard",
            agent: "codex",
            files: ["src/schema.ts"]
          }
        }
      },
      client,
      () => ({ branch: "feat/auth", repo: "app" })
    );
    const announceText = ((announce?.result as { content: Array<{ text: string }> }).content[0]).text;
    expect(announceText).toContain("Potential overlaps from teammates");
    expect(announceText).toContain("Marek");

    const delegated = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "hub_delegate_task",
          arguments: {
            peer_name: "Marek",
            agent: "codex",
            prompt: "Run schema migration check"
          }
        }
      },
      client
    );
    const delegatedText = ((delegated?.result as { content: Array<{ text: string }> }).content[0]).text;
    expect(delegatedText).toContain("pending");
    expect(delegatedText).toContain("Marek");

    await bridge.stop();
    expect(fs.existsSync(bridgePath)).toBe(false);
  });

  it("returns an actionable error when not connected to a room", async () => {
    const disconnected: BridgeApiClient = {
      getStatus: async () => ({
        connected: false,
        mode: "off",
        status: "disconnected",
        roomName: "",
        peerName: "Adrian",
        peers: []
      }),
      getMessages: async () => ({ connected: false, roomName: "", messages: [] }),
      getPeers: async () => ({ connected: false, peers: [] }),
      postMessage: async () => ({ ok: false, error: "Not connected" })
    };

    const res = await handleMcpRequest(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "hub_read_messages", arguments: {} } },
      disconnected
    );
    const result = res?.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Not connected");
  });
});
