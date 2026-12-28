import { describe, expect, it } from "vitest";
import {
  isCodexTomlInstalled,
  isMcpJsonInstalled,
  patchCodexToml,
  patchMcpJson,
  unpatchCodexToml,
  unpatchMcpJson
} from "../electron/core/hub-integrations";

describe("hub-integrations config patchers", () => {
  it("patches and unpatches Codex config.toml while preserving existing sections and escaping Windows paths", () => {
    const initial = [
      'model = "o3"',
      "",
      "[mcp_servers.other]",
      'command = "npx"',
      'args = ["other-mcp"]'
    ].join("\n");

    const winPath = "C:\\Users\\Kuba\\AppData\\Roaming\\Orchestrator\\agent-hub\\mcp-server.cjs";
    const patched = patchCodexToml(initial, winPath);
    expect(isCodexTomlInstalled(patched)).toBe(true);
    expect(patched).toContain('model = "o3"');
    expect(patched).toContain("[mcp_servers.other]");
    expect(patched).toContain(JSON.stringify(winPath));

    const updated = patchCodexToml(patched, "/Applications/Orchestrator/mcp-server.cjs");
    expect(updated.match(/\[mcp_servers\.orchestrator_hub\]/g)?.length).toBe(1);
    expect(updated).toContain('"/Applications/Orchestrator/mcp-server.cjs"');

    const cleaned = unpatchCodexToml(updated);
    expect(isCodexTomlInstalled(cleaned)).toBe(false);
    expect(cleaned).toContain("[mcp_servers.other]");
    expect(cleaned).toContain('model = "o3"');
  });

  it("patches and unpatches MCP JSON configs without touching other servers", () => {
    const initial = JSON.stringify(
      {
        theme: "dark",
        mcpServers: {
          filesystem: { command: "npx", args: ["-y", "fs"] }
        }
      },
      null,
      2
    );

    const patched = patchMcpJson(initial, "/tmp/agent-hub/mcp-server.cjs");
    expect(isMcpJsonInstalled(patched)).toBe(true);
    const parsed = JSON.parse(patched) as { theme: string; mcpServers: Record<string, unknown> };
    expect(parsed.theme).toBe("dark");
    expect(parsed.mcpServers.filesystem).toBeDefined();
    expect(parsed.mcpServers.orchestrator_hub).toEqual({
      command: "node",
      args: ["/tmp/agent-hub/mcp-server.cjs"]
    });

    const cleaned = unpatchMcpJson(patched);
    expect(isMcpJsonInstalled(cleaned)).toBe(false);
    const cleanedObj = JSON.parse(cleaned) as { mcpServers: Record<string, unknown> };
    expect(cleanedObj.mcpServers.filesystem).toBeDefined();

    // Also works from empty file.
    const fresh = patchMcpJson("", "/tmp/mcp.cjs");
    expect(isMcpJsonInstalled(fresh)).toBe(true);
  });
});
