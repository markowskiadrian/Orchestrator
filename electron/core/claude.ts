import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ClaudeAccount, CodexUsageSnapshot, PlaceholderInput, RateLimitWindow } from "./types";
import { writeFileSecureAtomic } from "./vault";

const execFileAsync = promisify(execFile);
const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const KEYCHAIN_SERVICE = "Claude Code-credentials";

export interface ClaudeCredentialsPayload {
  claudeAiOauth?: {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    scopes?: string[];
    subscriptionType?: string;
    email?: string;
  };
}

export function getClaudeCredentialsPath(): string {
  return path.join(os.homedir(), ".claude", ".credentials.json");
}

export function readLiveClaudeCredentials(): string | null {
  if (process.platform === "darwin") {
    try {
      const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
      const out = execFileSync("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
      }).trim();
      if (out.startsWith("{")) return out;
    } catch {
      // Fall back to ~/.claude/.credentials.json when Keychain item is absent.
    }
  }

  try {
    const raw = fs.readFileSync(getClaudeCredentialsPath(), "utf8").trim();
    return raw.startsWith("{") ? raw : null;
  } catch {
    return null;
  }
}

export async function writeLiveClaudeCredentials(rawJson: string): Promise<void> {
  if (process.platform === "darwin") {
    try {
      const account = os.userInfo().username || "claude";
      await execFileAsync(
        "security",
        ["add-generic-password", "-U", "-a", account, "-s", KEYCHAIN_SERVICE, "-w", rawJson],
        { timeout: 10_000 }
      );
    } catch {
      // Still write the fallback file below so non-Keychain reads stay updated.
    }
  }
  writeFileSecureAtomic(getClaudeCredentialsPath(), rawJson);
}

export function parseClaudeCredentials(rawJson: string): ClaudeCredentialsPayload {
  const parsed = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid Claude credentials JSON.");
  }
  return parsed as ClaudeCredentialsPayload;
}

export function detectActiveClaudeAccessToken(rawJson: string | null = readLiveClaudeCredentials()): string | null {
  if (!rawJson) return null;
  try {
    return parseClaudeCredentials(rawJson).claudeAiOauth?.accessToken ?? null;
  } catch {
    return null;
  }
}

export function upsertClaudeAccount(
  accounts: ClaudeAccount[],
  rawJson: string,
  options: { targetSlotId?: string | null; preferredLabel?: string | null } = {}
): { account: ClaudeAccount; accounts: ClaudeAccount[] } {
  const parsed = parseClaudeCredentials(rawJson);
  const oauth = parsed.claudeAiOauth;
  if (!oauth?.accessToken) {
    throw new Error("Claude credentials do not contain an OAuth access token.");
  }

  const email = oauth.email?.trim() || "";
  const planType = oauth.subscriptionType?.trim() || "";
  const trimmedLabel = options.preferredLabel?.trim() || null;
  const next = [...accounts];

  let index = -1;
  if (options.targetSlotId) {
    index = next.findIndex((a) => a.id === options.targetSlotId);
  }
  if (index === -1) {
    index = next.findIndex((a) => {
      if (email && a.email && a.email.toLowerCase() === email.toLowerCase()) return true;
      if (a.rawCredentialsJson) {
        try {
          return parseClaudeCredentials(a.rawCredentialsJson).claudeAiOauth?.accessToken === oauth.accessToken;
        } catch {
          return false;
        }
      }
      return false;
    });
  }

  if (index !== -1) {
    const current = next[index];
    const updated: ClaudeAccount = {
      ...current,
      label: trimmedLabel ?? current.label,
      email: email || current.email,
      planType: planType || current.planType,
      rawCredentialsJson: rawJson
    };
    next[index] = updated;
    return { account: updated, accounts: next };
  }

  const created: ClaudeAccount = {
    id: crypto.randomUUID(),
    label: trimmedLabel ?? (email ? email.split("@")[0] : `Claude ${next.length + 1}`),
    email,
    planType,
    rawCredentialsJson: rawJson,
    cachedUsage: null,
    addedAt: new Date().toISOString()
  };
  next.push(created);
  return { account: created, accounts: next };
}

export function addClaudePlaceholders(
  accounts: ClaudeAccount[],
  entries: PlaceholderInput[]
): { added: number; accounts: ClaudeAccount[] } {
  const next = [...accounts];
  let added = 0;

  for (const entry of entries) {
    const label = entry.label.trim();
    if (!label) continue;
    const email = entry.email?.trim() || "";
    const exists = next.some((a) => {
      if (email && a.email && a.email.toLowerCase() === email.toLowerCase()) return true;
      return !email && a.label.toLowerCase() === label.toLowerCase();
    });
    if (exists) continue;

    next.push({
      id: crypto.randomUUID(),
      label,
      email,
      planType: "",
      rawCredentialsJson: null,
      cachedUsage: null,
      addedAt: new Date().toISOString()
    });
    added += 1;
  }

  return { added, accounts: next };
}

export async function fetchClaudeUsage(
  account: ClaudeAccount,
  fetchImpl: typeof fetch = fetch
): Promise<CodexUsageSnapshot> {
  if (!account.rawCredentialsJson) {
    throw new Error("Claude account is not signed in.");
  }
  const accessToken = parseClaudeCredentials(account.rawCredentialsJson).claudeAiOauth?.accessToken;
  if (!accessToken) {
    throw new Error("Missing Claude OAuth token.");
  }

  const response = await fetchImpl(CLAUDE_USAGE_URL, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": "claude-code/1.0.0",
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new Error(`Claude usage request failed (HTTP ${response.status}).`);
  }

  const data = await response.json();
  return decodeClaudeUsage(data);
}

/** Maps Anthropic's `five_hour` / `seven_day` usage payload onto the shared quota snapshot shape. */
export function decodeClaudeUsage(raw: unknown, fetchedAt: Date = new Date()): CodexUsageSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid Claude usage payload.");
  }
  const root = raw as Record<string, unknown>;
  const primaryWindow = parseClaudeWindow(root.five_hour, 18_000);
  const secondaryWindow = parseClaudeWindow(root.seven_day, 604_800);
  const limitReached = Boolean(
    (primaryWindow && primaryWindow.usedPercent >= 100) ||
    (secondaryWindow && secondaryWindow.usedPercent >= 100)
  );

  return {
    planType: null,
    allowed: !limitReached,
    limitReached,
    primaryWindow,
    secondaryWindow,
    additionalLimits: [],
    fetchedAt: fetchedAt.toISOString()
  };
}

function parseClaudeWindow(raw: unknown, windowSeconds: number): RateLimitWindow | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.utilization !== "number" || !Number.isFinite(obj.utilization)) return null;

  return {
    usedPercent: Math.max(0, Math.min(100, obj.utilization)),
    limitWindowSeconds: windowSeconds,
    resetAfterSeconds: null,
    resetAt: typeof obj.resets_at === "string" && obj.resets_at.trim() ? obj.resets_at : null
  };
}
