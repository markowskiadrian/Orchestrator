import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HubAgentTarget, HubIntegrationStatus } from "./hub-types";
import { getDefaultVaultPath, writeFileSecureAtomic } from "./vault";

const SERVER_KEY = "orchestrator_hub";

export function getAgentHubDir(vaultPath?: string): string {
  return path.join(path.dirname(vaultPath ?? getDefaultVaultPath()), "agent-hub");
}

export function getBridgeFilePath(vaultPath?: string): string {
  return path.join(getAgentHubDir(vaultPath), "bridge.json");
}

export function getHubHistoryFilePath(vaultPath?: string): string {
  return path.join(getAgentHubDir(vaultPath), "hub-history.json");
}

export function getMcpScriptPath(vaultPath?: string): string {
  return path.join(getAgentHubDir(vaultPath), "mcp-server.cjs");
}

export function deployMcpScript(sourceBundlePath: string, vaultPath?: string): string {
  const dest = getMcpScriptPath(vaultPath);
  if (!fs.existsSync(sourceBundlePath)) {
    return dest;
  }
  const sourceBuf = fs.readFileSync(sourceBundlePath);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });

  let needsWrite = true;
  if (fs.existsSync(dest)) {
    try {
      const existing = fs.readFileSync(dest);
      if (existing.equals(sourceBuf)) needsWrite = false;
    } catch {
      needsWrite = true;
    }
  }
  if (needsWrite) {
    fs.writeFileSync(dest, sourceBuf);
    if (process.platform !== "win32") {
      try { fs.chmodSync(dest, 0o755); } catch { /* ignore */ }
    }
  }
  return dest;
}

export interface IntegrationPathOptions {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export function resolveIntegrationConfigPath(
  target: HubAgentTarget,
  opts: IntegrationPathOptions = {}
): string {
  const home = opts.homeDir ?? os.homedir();
  const env = opts.env ?? process.env;
  if (target === "codex") {
    const codexHome = env.CODEX_HOME || path.join(home, ".codex");
    return path.join(codexHome, "config.toml");
  }
  if (target === "antigravity") {
    return path.join(home, ".gemini", "antigravity", "mcp_config.json");
  }
  return path.join(home, ".claude.json");
}

const TOML_HEADER = `[mcp_servers.${SERVER_KEY}]`;

function findTomlSectionRange(lines: string[], header: string): { start: number; end: number } | null {
  const start = lines.findIndex((line) => line.trim() === header);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

export function isCodexTomlInstalled(content: string): boolean {
  const lines = content.split(/\r?\n/);
  return findTomlSectionRange(lines, TOML_HEADER) !== null;
}

export function patchCodexToml(existingToml: string, mcpScriptPath: string): string {
  const eol = existingToml.includes("\r\n") ? "\r\n" : "\n";
  const escapedArg = JSON.stringify(mcpScriptPath);
  const blockLines = [
    TOML_HEADER,
    `command = "node"`,
    `args = [${escapedArg}]`
  ];

  const lines = existingToml ? existingToml.split(/\r?\n/) : [];
  const range = findTomlSectionRange(lines, TOML_HEADER);

  if (range) {
    const before = lines.slice(0, range.start);
    const after = lines.slice(range.end);
    const merged = [...before, ...blockLines, ...(after.length > 0 && after[0].trim() !== "" ? [""] : []), ...after];
    return `${merged.join(eol).replace(/\s+$/, "")}${eol}`;
  }

  const trimmed = existingToml.replace(/\s+$/, "");
  if (!trimmed) {
    return `${blockLines.join(eol)}${eol}`;
  }
  return `${trimmed}${eol}${eol}${blockLines.join(eol)}${eol}`;
}

export function unpatchCodexToml(existingToml: string): string {
  if (!existingToml) return "";
  const eol = existingToml.includes("\r\n") ? "\r\n" : "\n";
  const lines = existingToml.split(/\r?\n/);
  const range = findTomlSectionRange(lines, TOML_HEADER);
  if (!range) return existingToml;

  const before = lines.slice(0, range.start);
  const after = lines.slice(range.end);
  while (before.length > 0 && before[before.length - 1].trim() === "") before.pop();
  while (after.length > 0 && after[0].trim() === "") after.shift();

  if (before.length === 0 && after.length === 0) return "";
  if (before.length === 0) return `${after.join(eol)}${eol}`;
  if (after.length === 0) return `${before.join(eol)}${eol}`;
  return `${before.join(eol)}${eol}${eol}${after.join(eol)}${eol}`;
}

export function isMcpJsonInstalled(content: string): boolean {
  if (!content.trim()) return false;
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const servers = parsed.mcpServers;
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) return false;
    return SERVER_KEY in (servers as Record<string, unknown>);
  } catch {
    return false;
  }
}

export function patchMcpJson(existingJson: string, mcpScriptPath: string): string {
  let root: Record<string, unknown> = {};
  if (existingJson.trim()) {
    const parsed = JSON.parse(existingJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Existing MCP config JSON must be an object.");
    }
    root = parsed as Record<string, unknown>;
  }

  const existingServers = root.mcpServers;
  const mcpServers =
    existingServers && typeof existingServers === "object" && !Array.isArray(existingServers)
      ? { ...(existingServers as Record<string, unknown>) }
      : {};

  mcpServers[SERVER_KEY] = {
    command: "node",
    args: [mcpScriptPath]
  };
  root.mcpServers = mcpServers;
  return `${JSON.stringify(root, null, 2)}\n`;
}

export function unpatchMcpJson(existingJson: string): string {
  if (!existingJson.trim()) return "";
  const parsed = JSON.parse(existingJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Existing MCP config JSON must be an object.");
  }
  const root = parsed as Record<string, unknown>;
  if (root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)) {
    const mcpServers = { ...(root.mcpServers as Record<string, unknown>) };
    delete mcpServers[SERVER_KEY];
    root.mcpServers = mcpServers;
  }
  return `${JSON.stringify(root, null, 2)}\n`;
}

const TARGET_LABELS: Record<HubAgentTarget, string> = {
  codex: "Codex CLI",
  antigravity: "Antigravity",
  claude: "Claude Code"
};

export function getIntegrationStatuses(opts: IntegrationPathOptions = {}): HubIntegrationStatus[] {
  const targets: HubAgentTarget[] = ["codex", "antigravity", "claude"];
  return targets.map((target) => {
    const configPath = resolveIntegrationConfigPath(target, opts);
    const dirExists = fs.existsSync(path.dirname(configPath));
    const fileExists = fs.existsSync(configPath);
    let installed = false;
    let error: string | null = null;

    if (fileExists) {
      try {
        const content = fs.readFileSync(configPath, "utf8");
        installed = target === "codex" ? isCodexTomlInstalled(content) : isMcpJsonInstalled(content);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      target,
      label: TARGET_LABELS[target],
      configPath,
      detected: fileExists || dirExists,
      installed,
      error
    };
  });
}

export function installIntegration(
  target: HubAgentTarget,
  mcpScriptPath: string,
  opts: IntegrationPathOptions = {}
): { ok: boolean; message: string; configPath: string } {
  const configPath = resolveIntegrationConfigPath(target, opts);
  try {
    const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
    const next = target === "codex"
      ? patchCodexToml(existing, mcpScriptPath)
      : patchMcpJson(existing, mcpScriptPath);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSecureAtomic(configPath, next);
    return { ok: true, message: `${TARGET_LABELS[target]} configured.`, configPath };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
      configPath
    };
  }
}

export function uninstallIntegration(
  target: HubAgentTarget,
  opts: IntegrationPathOptions = {}
): { ok: boolean; message: string; configPath: string } {
  const configPath = resolveIntegrationConfigPath(target, opts);
  try {
    if (!fs.existsSync(configPath)) {
      return { ok: true, message: `${TARGET_LABELS[target]} already removed.`, configPath };
    }
    const existing = fs.readFileSync(configPath, "utf8");
    const next = target === "codex" ? unpatchCodexToml(existing) : unpatchMcpJson(existing);
    writeFileSecureAtomic(configPath, next);
    return { ok: true, message: `${TARGET_LABELS[target]} removed.`, configPath };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
      configPath
    };
  }
}

export { buildAgentRulePrompt, buildCliSnippet, buildUniversalMcpJson } from "./hub-snippets";
