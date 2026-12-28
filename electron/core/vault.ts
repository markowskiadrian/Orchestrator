import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { identityFromAuthJson, identityOfAccount, sameIdentity } from "./identity";
import { parseJwtMetadata } from "./jwt";
import { DEFAULT_SETTINGS, type AppSettings, type CodexAccount, type PlaceholderInput, type VaultData } from "./types";

export interface AuthJsonPayload {
  auth_mode?: string;
  OPENAI_API_KEY?: string | null;
  last_refresh?: string;
  tokens?: {
    id_token?: string;
    access_token?: string;
    refresh_token?: string;
    account_id?: string;
  };
}

export function getDefaultVaultPath(platform: NodeJS.Platform = process.platform): string {
  const home = os.homedir();
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Orchestrator", "vault.json");
  }
  if (platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Orchestrator", "vault.json");
  }
  const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(configHome, "Orchestrator", "vault.json");
}

/** Writes atomically via a sibling temp file; applies 0o600 on POSIX so credentials stay owner-only. */
export function writeFileSecureAtomic(destination: string, content: string): void {
  const dir = path.dirname(destination);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const tempPath = path.join(dir, `.${path.basename(destination)}.tmp-${crypto.randomUUID()}`);
  const isPosix = process.platform !== "win32";
  const fd = fs.openSync(tempPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, isPosix ? 0o600 : undefined);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
  } catch (error) {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
    throw error;
  }

  try {
    fs.renameSync(tempPath, destination);
    if (isPosix) fs.chmodSync(destination, 0o600);
  } catch (error) {
    try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
    throw error;
  }
}

export function parseAuthJson(rawJson: string): AuthJsonPayload {
  const parsed = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Plik auth.json ma nieprawidłowy format JSON.");
  }
  return parsed as AuthJsonPayload;
}

export function updatingAuthTokens(
  rawJson: string,
  updates: { accessToken?: string; refreshToken?: string; idToken?: string; lastRefresh?: Date }
): string {
  const root = JSON.parse(rawJson) as Record<string, unknown>;
  const tokens = (root.tokens && typeof root.tokens === "object" && !Array.isArray(root.tokens))
    ? { ...(root.tokens as Record<string, unknown>) }
    : {};

  if (updates.accessToken) tokens.access_token = updates.accessToken;
  if (updates.refreshToken) tokens.refresh_token = updates.refreshToken;
  if (updates.idToken) tokens.id_token = updates.idToken;
  root.tokens = tokens;
  root.last_refresh = (updates.lastRefresh ?? new Date()).toISOString();

  return JSON.stringify(root, null, 2);
}

export function normalizeSettings(raw: (Omit<Partial<AppSettings>, "sortMode"> & { refreshInterval?: string; sortMode?: string }) | undefined): AppSettings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  let refreshPolicy = raw.refreshPolicy;
  if (!refreshPolicy && raw.refreshInterval) {
    refreshPolicy = raw.refreshInterval === "manual" ? "manual" : "onReset";
  }
  return {
    profileName: typeof raw.profileName === "string" ? raw.profileName : "",
    language: raw.language === "pl" ? "pl" : "en",
    theme: raw.theme === "light" || raw.theme === "system" ? raw.theme : "dark",
    refreshPolicy: refreshPolicy === "manual" ? "manual" : "onReset",
    // Migrate removed "recommended" mode to "soonestReset" so rows never jump around.
    sortMode: raw.sortMode === "alphabetical" ? "alphabetical" : "soonestReset",
    restartChatGPTOnSwitch: typeof raw.restartChatGPTOnSwitch === "boolean" ? raw.restartChatGPTOnSwitch : true,
    warmupMode: raw.warmupMode === "afterFiveHourReset" || raw.warmupMode === "dailyTime" || raw.warmupMode === "both"
      ? raw.warmupMode
      : "off",
    dailyWarmupHour: typeof raw.dailyWarmupHour === "number" ? raw.dailyWarmupHour : 7,
    dailyWarmupMinute: typeof raw.dailyWarmupMinute === "number" ? raw.dailyWarmupMinute : 30,
    maskEmails: Boolean(raw.maskEmails),
    resetForecastEnabled: typeof raw.resetForecastEnabled === "boolean" ? raw.resetForecastEnabled : true,
    resetBurnAlertsEnabled: typeof raw.resetBurnAlertsEnabled === "boolean" ? raw.resetBurnAlertsEnabled : true,
    resetBurnThresholdPct:
      typeof raw.resetBurnThresholdPct === "number" && Number.isFinite(raw.resetBurnThresholdPct)
        ? Math.max(10, Math.min(90, Math.round(raw.resetBurnThresholdPct)))
        : 35,
    widgetVisible: typeof raw.widgetVisible === "boolean" ? raw.widgetVisible : false,
    widgetMode: raw.widgetMode === "minimal" || raw.widgetMode === "advanced" ? raw.widgetMode : "compact",
    widgetProviderFilter:
      raw.widgetProviderFilter === "codex" ||
      raw.widgetProviderFilter === "claude" ||
      raw.widgetProviderFilter === "antigravity"
        ? raw.widgetProviderFilter
        : "all",
    widgetAlwaysOnTop: typeof raw.widgetAlwaysOnTop === "boolean" ? raw.widgetAlwaysOnTop : false,
    widgetPosition:
      raw.widgetPosition &&
      typeof raw.widgetPosition === "object" &&
      !Array.isArray(raw.widgetPosition) &&
      typeof raw.widgetPosition.x === "number" &&
      Number.isFinite(raw.widgetPosition.x) &&
      typeof raw.widgetPosition.y === "number" &&
      Number.isFinite(raw.widgetPosition.y)
        ? { x: Math.round(raw.widgetPosition.x), y: Math.round(raw.widgetPosition.y) }
        : null,
    autoCheckUpdates: typeof raw.autoCheckUpdates === "boolean" ? raw.autoCheckUpdates : true,
    weeklyPctPerFiveHour:
      typeof raw.weeklyPctPerFiveHour === "number" && Number.isFinite(raw.weeklyPctPerFiveHour)
        ? Math.max(5, Math.min(100, Math.round(raw.weeklyPctPerFiveHour)))
        : 16,
    antigravityGeminiPctPerFiveHour:
      typeof raw.antigravityGeminiPctPerFiveHour === "number" && Number.isFinite(raw.antigravityGeminiPctPerFiveHour)
        ? Math.max(5, Math.min(100, Math.round(raw.antigravityGeminiPctPerFiveHour)))
        : 25,
    antigravityClaudePctPerFiveHour:
      typeof raw.antigravityClaudePctPerFiveHour === "number" && Number.isFinite(raw.antigravityClaudePctPerFiveHour)
        ? Math.max(5, Math.min(100, Math.round(raw.antigravityClaudePctPerFiveHour)))
        : 50,
    usageAnalyticsEnabled: typeof raw.usageAnalyticsEnabled === "boolean" ? raw.usageAnalyticsEnabled : true,
    showCostEstimate: typeof raw.showCostEstimate === "boolean" ? raw.showCostEstimate : true,
    showActivityHeatmap: typeof raw.showActivityHeatmap === "boolean" ? raw.showActivityHeatmap : true,
    hubDisplayName: typeof raw.hubDisplayName === "string" ? raw.hubDisplayName.slice(0, 64) : "",
    hubPort:
      typeof raw.hubPort === "number" && Number.isFinite(raw.hubPort) && raw.hubPort >= 1024 && raw.hubPort <= 65535
        ? Math.round(raw.hubPort)
        : 47821,
    hubNotifications: typeof raw.hubNotifications === "boolean" ? raw.hubNotifications : true,
    hubTaskWorkspaceDir: typeof raw.hubTaskWorkspaceDir === "string" ? raw.hubTaskWorkspaceDir : ""
  };
}

function normalizeAccount(raw: Record<string, unknown>): CodexAccount {
  let rawAuthJson: string | null = null;
  if (typeof raw.rawAuthJson === "string" && raw.rawAuthJson.trim()) {
    rawAuthJson = raw.rawAuthJson;
  } else if (typeof raw.rawAuthJSON === "string" && raw.rawAuthJSON.trim()) {
    const legacy = raw.rawAuthJSON.trim();
    if (legacy.startsWith("{")) {
      rawAuthJson = legacy;
    } else {
      // Legacy Swift Data fields were base64-encoded JSON strings.
      try {
        const decoded = Buffer.from(legacy, "base64").toString("utf8");
        if (decoded.trim().startsWith("{")) rawAuthJson = decoded;
      } catch {
        rawAuthJson = null;
      }
    }
  }

  return {
    id: typeof raw.id === "string" ? raw.id : crypto.randomUUID(),
    label: typeof raw.label === "string" ? raw.label : "Konto",
    email: typeof raw.email === "string" ? raw.email : "",
    accountId: typeof raw.accountId === "string" ? raw.accountId : "",
    userId: typeof raw.userId === "string" && raw.userId
      ? raw.userId
      : identityFromAuthJson(rawAuthJson).userId ?? "",
    planType: typeof raw.planType === "string" ? raw.planType : "",
    subscriptionUntil: typeof raw.subscriptionUntil === "string" ? raw.subscriptionUntil : null,
    rawAuthJson,
    warmupEnabled: typeof raw.warmupEnabled === "boolean" ? raw.warmupEnabled : true,
    lastWarmupAt: typeof raw.lastWarmupAt === "string" ? raw.lastWarmupAt : null,
    lastWarmupStatus: typeof raw.lastWarmupStatus === "string" ? raw.lastWarmupStatus : null,
    cachedUsage: (raw.cachedUsage && typeof raw.cachedUsage === "object")
      ? (raw.cachedUsage as CodexAccount["cachedUsage"])
      : null,
    addedAt: typeof raw.addedAt === "string" ? raw.addedAt : new Date().toISOString()
  };
}

export function loadVault(vaultPath: string = getDefaultVaultPath()): VaultData {
  try {
    const raw = fs.readFileSync(vaultPath, "utf8");
    const parsed = JSON.parse(raw) as { accounts?: unknown[]; claudeAccounts?: unknown[]; settings?: Record<string, unknown> };
    return {
      accounts: Array.isArray(parsed.accounts)
        ? parsed.accounts
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
            .map(normalizeAccount)
        : [],
      claudeAccounts: Array.isArray(parsed.claudeAccounts)
        ? (parsed.claudeAccounts as VaultData["claudeAccounts"])
        : [],
      settings: normalizeSettings(parsed.settings as Partial<AppSettings> & { refreshInterval?: string; sortMode?: string })
    };
  } catch {
    return { accounts: [], claudeAccounts: [], settings: { ...DEFAULT_SETTINGS } };
  }
}

export function saveVault(vault: VaultData, vaultPath: string = getDefaultVaultPath()): void {
  writeFileSecureAtomic(vaultPath, JSON.stringify(vault, null, 2));
}

export function upsertAccountFromAuthJson(
  accounts: CodexAccount[],
  rawAuthJson: string,
  options: { targetSlotId?: string | null; preferredLabel?: string | null } = {}
): { account: CodexAccount; accounts: CodexAccount[]; alreadyLinked: boolean } {
  const payload = parseAuthJson(rawAuthJson);
  const tokens = payload.tokens;
  if (!tokens?.access_token && !tokens?.id_token) {
    throw new Error("Plik auth.json nie zawiera tokenów logowania.");
  }

  const meta = parseJwtMetadata(tokens.id_token);
  const identity = identityFromAuthJson(rawAuthJson);
  const accountId = identity.accountId ?? "";
  const userId = identity.userId ?? "";
  const email = identity.email ?? "";
  const planType = meta.planType ?? "";
  const next = [...accounts];

  const matches = (a: CodexAccount) => sameIdentity(identityOfAccount(a), identity);
  const linkedIndex = next.findIndex((a) => Boolean(a.rawAuthJson) && matches(a));

  let index = -1;
  let alreadyLinked = false;
  const slotIndex = options.targetSlotId ? next.findIndex((a) => a.id === options.targetSlotId) : -1;

  if (linkedIndex !== -1) {
    // Same person + workspace is already stored: refresh its tokens instead of overwriting another slot.
    index = linkedIndex;
    alreadyLinked = linkedIndex !== slotIndex;
  } else if (slotIndex !== -1 && !next[slotIndex].rawAuthJson) {
    index = slotIndex;
  } else {
    // Unlinked placeholder matching by email; a slot linked to someone else is never overwritten.
    index = next.findIndex((a) => !a.rawAuthJson && matches(a));
  }

  const trimmedLabel = options.preferredLabel?.trim() || null;

  if (index !== -1) {
    const current = next[index];
    const updated: CodexAccount = {
      ...current,
      label: alreadyLinked ? current.label : trimmedLabel ?? current.label,
      email: email || current.email,
      accountId: accountId || current.accountId,
      userId: userId || current.userId,
      planType: planType || current.planType,
      subscriptionUntil: meta.subscriptionUntil ?? current.subscriptionUntil,
      rawAuthJson
    };
    next[index] = updated;
    return { account: updated, accounts: next, alreadyLinked };
  }

  const fallbackLabel =
    trimmedLabel ??
    meta.name ??
    (email ? email.split("@")[0] : `Konto ${next.length + 1}`);

  const created: CodexAccount = {
    id: crypto.randomUUID(),
    label: fallbackLabel,
    email,
    accountId,
    userId,
    planType,
    subscriptionUntil: meta.subscriptionUntil,
    rawAuthJson,
    warmupEnabled: true,
    lastWarmupAt: null,
    lastWarmupStatus: null,
    cachedUsage: null,
    addedAt: new Date().toISOString()
  };

  next.push(created);
  return { account: created, accounts: next, alreadyLinked: false };
}

/** Creates unlinked roster entries so all accounts stay visible immediately and link via 1-click browser OAuth. */
export function addPlaceholderAccounts(
  accounts: CodexAccount[],
  entries: PlaceholderInput[]
): { added: number; accounts: CodexAccount[] } {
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
      accountId: "",
      userId: "",
      planType: "",
      subscriptionUntil: null,
      rawAuthJson: null,
      warmupEnabled: true,
      lastWarmupAt: null,
      lastWarmupStatus: null,
      cachedUsage: null,
      addedAt: new Date().toISOString()
    });
    added += 1;
  }

  return { added, accounts: next };
}
