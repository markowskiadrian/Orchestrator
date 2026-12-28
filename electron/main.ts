import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Tray } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fetchAntigravityUsage } from "./core/antigravity";
import { withChatGPTRestart } from "./core/app-lifecycle";
import {
  addClaudePlaceholders,
  detectActiveClaudeAccessToken,
  fetchClaudeUsage,
  readLiveClaudeCredentials,
  upsertClaudeAccount,
  writeLiveClaudeCredentials
} from "./core/claude";
import { resolveCli } from "./core/cli-resolver";
import { fetchCodexUsage } from "./core/codex-usage";
import { runCodexOAuthLogin, runCodexWarmup } from "./core/oauth-warmup";
import {
  accountsNeedingStartupRefresh,
  nextScheduledResetCheck,
  orderAccounts,
  remainingPercent
} from "./core/ordering";
import {
  detectActiveIdentifier,
  getCodexAuthPath,
  matchesActiveAccount,
  readLiveAuthJson,
  switchToAccount,
  syncActiveTokensBack
} from "./core/switcher";
import type {
  AntigravitySnapshot,
  AppSettings,
  ClaudeAccount,
  CodexAccount,
  OrchestratorState,
  PlaceholderInput
} from "./core/types";
import {
  addPlaceholderAccounts,
  getDefaultVaultPath,
  loadVault,
  saveVault,
  upsertAccountFromAuthJson,
  writeFileSecureAtomic
} from "./core/vault";

const WARMUP_COOLDOWN_MS = 30 * 60_000;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let accounts: CodexAccount[] = [];
let claudeAccounts: ClaudeAccount[] = [];
let settings: AppSettings;
let activeAccountId: string | null = null;
let activeClaudeAccountId: string | null = null;
let antigravity: AntigravitySnapshot = {
  status: "signedOut",
  description: null,
  groups: [],
  rawOutput: null,
  errorMessage: null,
  fetchedAt: new Date().toISOString()
};

let isRefreshing = false;
const refreshingAccountIds = new Set<string>();
const refreshingClaudeIds = new Set<string>();
let isRefreshingAntigravity = false;
const warmingAccountIds = new Set<string>();
let loggingInSlotId: string | null = null;
let isLoggingInNew = false;
let oauthAbortController: AbortController | null = null;

let statusMessage: string | null = null;
let errorMessage: string | null = null;
let statusTimer: NodeJS.Timeout | null = null;
let resetTimer: NodeJS.Timeout | null = null;
let dailyWarmupTimer: NodeJS.Timeout | null = null;
let lastDailyWarmupDay: string | null = null;

function isPl(): boolean {
  return settings?.language === "pl";
}

function getProfileName(): string {
  try {
    const info = os.userInfo();
    return info.username || "Local";
  } catch {
    return "Local";
  }
}

function createTrayIcon(): Electron.NativeImage {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">
      <rect x="2" y="3" width="14" height="2.4" rx="1.2" fill="#000"/>
      <rect x="2" y="7.8" width="10.5" height="2.4" rx="1.2" fill="#000"/>
      <rect x="2" y="12.6" width="7.2" height="2.4" rx="1.2" fill="#000"/>
    </svg>
  `.trim();
  const img = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
  if (process.platform === "darwin") img.setTemplateImage(true);
  return img;
}

function getAllResetCandidates() {
  return [
    ...accounts.map((a) => ({ id: a.id, label: a.label, isLinked: Boolean(a.rawAuthJson), cachedUsage: a.cachedUsage })),
    ...claudeAccounts.map((a) => ({
      id: `claude:${a.id}`,
      label: a.label,
      isLinked: Boolean(a.rawCredentialsJson),
      cachedUsage: a.cachedUsage
    }))
  ];
}

function buildState(): OrchestratorState {
  const orderedCodex = orderAccounts(accounts, settings.sortMode);
  const orderedClaude = orderAccounts(claudeAccounts, settings.sortMode);
  const authPath = getCodexAuthPath();

  return {
    profileName: settings.profileName.trim() || getProfileName(),
    accounts: orderedCodex,
    activeAccountId,
    claudeAccounts: orderedClaude,
    activeClaudeAccountId,
    antigravity,
    settings,
    diagnostics: {
      platform: process.platform,
      codexPath: resolveCli("codex"),
      claudePath: resolveCli("claude"),
      agyPath: resolveCli("agy"),
      authFilePath: authPath,
      authFileExists: fs.existsSync(authPath),
      vaultFilePath: getDefaultVaultPath()
    },
    nextScheduledCheck: nextScheduledResetCheck(getAllResetCandidates(), settings.refreshPolicy),
    isRefreshing,
    refreshingAccountIds: [...refreshingAccountIds],
    refreshingClaudeIds: [...refreshingClaudeIds],
    isRefreshingAntigravity,
    warmingAccountIds: [...warmingAccountIds],
    loggingInSlotId,
    isLoggingInNew,
    statusMessage,
    errorMessage
  };
}

function emitState(): void {
  const state = buildState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("state:changed", state);
  }
  updateTrayMenu();
}

function persistVault(): void {
  saveVault({ accounts, claudeAccounts, settings });
}

function recomputeActive(): void {
  const identifier = detectActiveIdentifier();
  activeAccountId = accounts.find((a) => matchesActiveAccount(a, identifier))?.id ?? null;

  const activeClaudeToken = detectActiveClaudeAccessToken();
  activeClaudeAccountId = activeClaudeToken
    ? claudeAccounts.find((a) => a.rawCredentialsJson?.includes(activeClaudeToken))?.id ?? null
    : null;
}

/** Keeps the locally logged-in Codex account on the roster: syncs its rotated tokens or adds it if unknown. */
function syncLiveAccount(): boolean {
  let changed = false;
  const synced = syncActiveTokensBack(accounts);
  if (synced.changed) {
    accounts = synced.accounts;
    changed = true;
  }

  const identifier = detectActiveIdentifier();
  const known = accounts.some((a) => matchesActiveAccount(a, identifier));
  if (!known && (identifier.userId || identifier.email || identifier.accountId)) {
    const liveRaw = readLiveAuthJson();
    if (liveRaw) {
      try {
        accounts = upsertAccountFromAuthJson(accounts, liveRaw).accounts;
        changed = true;
      } catch {
        // Ignore malformed live auth file.
      }
    }
  }

  // Only import Claude if local credentials already exist; never create empty entries unprompted.
  const liveClaude = readLiveClaudeCredentials();
  if (liveClaude && claudeAccounts.length === 0) {
    try {
      claudeAccounts = upsertClaudeAccount(claudeAccounts, liveClaude).accounts;
      changed = true;
    } catch {
      // Ignore malformed Claude credentials.
    }
  }

  return changed;
}

function setStatus(msg: string): void {
  statusMessage = msg;
  errorMessage = null;
  if (statusTimer) clearTimeout(statusTimer);
  emitState();
  statusTimer = setTimeout(() => {
    if (statusMessage === msg) {
      statusMessage = null;
      emitState();
    }
  }, 3200);
}

function setError(msg: string | null): void {
  errorMessage = msg;
  emitState();
}

function scheduleNextReset(): void {
  if (resetTimer) {
    clearTimeout(resetTimer);
    resetTimer = null;
  }
  const next = nextScheduledResetCheck(getAllResetCandidates(), settings.refreshPolicy);
  if (!next) return;

  const delay = Math.min(24 * 60 * 60_000, Math.max(1000, Date.parse(next.date) - Date.now()));
  const dueIds = next.accountIds;
  resetTimer = setTimeout(async () => {
    const codexIds = dueIds.filter((id) => !id.startsWith("claude:"));
    const claudeIds = dueIds.filter((id) => id.startsWith("claude:")).map((id) => id.slice(7));
    await Promise.all([refreshAccounts(codexIds), refreshClaudeAccounts(claudeIds)]);
    await evaluateAfterResetWarmup(codexIds);
    scheduleNextReset();
  }, delay);
}

function scheduleDailyWarmup(): void {
  if (dailyWarmupTimer) {
    clearTimeout(dailyWarmupTimer);
    dailyWarmupTimer = null;
  }
  if (settings.warmupMode !== "dailyTime" && settings.warmupMode !== "both") return;

  const now = new Date();
  const target = new Date(now);
  target.setHours(settings.dailyWarmupHour, settings.dailyWarmupMinute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const delay = Math.max(1000, target.getTime() - now.getTime());

  dailyWarmupTimer = setTimeout(async () => {
    const dayKey = new Date().toISOString().slice(0, 10);
    if (lastDailyWarmupDay !== dayKey) {
      lastDailyWarmupDay = dayKey;
      for (const account of [...accounts]) {
        if (!account.warmupEnabled || !account.rawAuthJson) continue;
        if (account.lastWarmupAt && Date.now() - Date.parse(account.lastWarmupAt) < WARMUP_COOLDOWN_MS) continue;
        await warmupSingleAccount(account.id);
      }
    }
    scheduleDailyWarmup();
  }, delay);
}

async function refreshAccounts(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  const targets = accounts.filter((a) => idSet.has(a.id) && Boolean(a.rawAuthJson));
  if (targets.length === 0) return;

  for (const t of targets) refreshingAccountIds.add(t.id);
  emitState();

  let changed = false;
  await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await fetchCodexUsage(target);
        const idx = accounts.findIndex((a) => a.id === target.id);
        if (idx !== -1) {
          accounts[idx] = {
            ...accounts[idx],
            cachedUsage: result.snapshot,
            planType: result.snapshot.planType || accounts[idx].planType,
            rawAuthJson: result.updatedAuthJson ?? accounts[idx].rawAuthJson
          };
          if (result.updatedAuthJson && activeAccountId === target.id) {
            writeFileSecureAtomic(getCodexAuthPath(), result.updatedAuthJson);
          }
          changed = true;
        }
      } catch (err) {
        if (targets.length === 1) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
      } finally {
        refreshingAccountIds.delete(target.id);
      }
    })
  );

  if (changed) persistVault();
  emitState();
}

async function refreshClaudeAccounts(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  const targets = claudeAccounts.filter((a) => idSet.has(a.id) && Boolean(a.rawCredentialsJson));
  if (targets.length === 0) return;

  for (const t of targets) refreshingClaudeIds.add(t.id);
  emitState();

  let changed = false;
  await Promise.all(
    targets.map(async (target) => {
      try {
        const usage = await fetchClaudeUsage(target);
        const idx = claudeAccounts.findIndex((a) => a.id === target.id);
        if (idx !== -1) {
          claudeAccounts[idx] = { ...claudeAccounts[idx], cachedUsage: usage };
          changed = true;
        }
      } catch (err) {
        if (targets.length === 1) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
      } finally {
        refreshingClaudeIds.delete(target.id);
      }
    })
  );

  if (changed) persistVault();
  emitState();
}

async function refreshAntigravity(): Promise<void> {
  if (isRefreshingAntigravity) return;
  isRefreshingAntigravity = true;
  emitState();
  antigravity = await fetchAntigravityUsage();
  isRefreshingAntigravity = false;
  emitState();
}

async function refreshAll(): Promise<void> {
  if (isRefreshing) return;
  isRefreshing = true;
  errorMessage = null;

  if (syncLiveAccount()) persistVault();
  recomputeActive();
  emitState();

  await Promise.all([
    refreshAccounts(accounts.map((a) => a.id)),
    refreshClaudeAccounts(claudeAccounts.map((a) => a.id)),
    refreshAntigravity()
  ]);

  isRefreshing = false;
  scheduleNextReset();
  emitState();
  await evaluateAfterResetWarmup();
}

async function refreshStartupNeeded(): Promise<void> {
  const codexNeeded = accountsNeedingStartupRefresh(
    accounts.map((a) => ({ id: a.id, isLinked: Boolean(a.rawAuthJson), cachedUsage: a.cachedUsage })),
    activeAccountId,
    settings.refreshPolicy
  );
  const claudeNeeded = accountsNeedingStartupRefresh(
    claudeAccounts.map((a) => ({ id: a.id, isLinked: Boolean(a.rawCredentialsJson), cachedUsage: a.cachedUsage })),
    activeClaudeAccountId,
    settings.refreshPolicy
  );

  await Promise.all([
    codexNeeded.length > 0 ? refreshAccounts(codexNeeded) : Promise.resolve(),
    claudeNeeded.length > 0 ? refreshClaudeAccounts(claudeNeeded) : Promise.resolve(),
    settings.refreshPolicy === "onReset" ? refreshAntigravity() : Promise.resolve()
  ]);
  scheduleNextReset();
  await evaluateAfterResetWarmup();
}

async function warmupSingleAccount(accountId: string): Promise<void> {
  if (warmingAccountIds.has(accountId)) return;
  const target = accounts.find((a) => a.id === accountId);
  if (!target || !target.rawAuthJson) return;

  warmingAccountIds.add(accountId);
  emitState();

  const result = await runCodexWarmup(target);
  const idx = accounts.findIndex((a) => a.id === accountId);
  if (idx !== -1) {
    accounts[idx] = {
      ...accounts[idx],
      lastWarmupAt: new Date().toISOString(),
      lastWarmupStatus: result.message,
      rawAuthJson: result.updatedAuthJson ?? accounts[idx].rawAuthJson
    };
    if (result.updatedAuthJson && activeAccountId === accountId) {
      writeFileSecureAtomic(getCodexAuthPath(), result.updatedAuthJson);
    }
    persistVault();
  }

  warmingAccountIds.delete(accountId);
  if (result.succeeded) {
    setStatus(isPl() ? `Rozgrzano: ${target.label}` : `Warmed up: ${target.label}`);
    await refreshAccounts([accountId]);
    scheduleNextReset();
  } else {
    setError(`${target.label}: ${result.message}`);
  }
}

async function evaluateAfterResetWarmup(accountIds?: string[]): Promise<void> {
  if (settings.warmupMode !== "afterFiveHourReset" && settings.warmupMode !== "both") return;
  const filterSet = accountIds ? new Set(accountIds) : null;
  const now = Date.now();

  for (const account of [...accounts]) {
    if (filterSet && !filterSet.has(account.id)) continue;
    if (!account.warmupEnabled || !account.rawAuthJson) continue;
    if (account.lastWarmupAt && now - Date.parse(account.lastWarmupAt) < WARMUP_COOLDOWN_MS) continue;
    if (account.cachedUsage?.primaryWindow?.usedPercent === 0) {
      await warmupSingleAccount(account.id);
    }
  }
}

async function startOAuth(options: {
  slotId?: string | null;
  label?: string | null;
  switchImmediately?: boolean;
}): Promise<boolean> {
  if (oauthAbortController) {
    oauthAbortController.abort();
  }

  const controller = new AbortController();
  oauthAbortController = controller;
  loggingInSlotId = options.slotId ?? null;
  isLoggingInNew = !options.slotId;
  errorMessage = null;
  emitState();

  try {
    const runLogin = async () => {
      if (options.switchImmediately) {
        const synced = syncActiveTokensBack(accounts);
        if (synced.changed) {
          accounts = synced.accounts;
          persistVault();
        }
      }
      return runCodexOAuthLogin({
        targetMode: options.switchImmediately ? "live" : "isolated",
        signal: controller.signal
      });
    };

    const { rawAuthJson } = options.switchImmediately
      ? await withChatGPTRestart(settings.restartChatGPTOnSwitch, runLogin)
      : await runLogin();

    const upserted = upsertAccountFromAuthJson(accounts, rawAuthJson, {
      targetSlotId: options.slotId,
      preferredLabel: options.label
    });
    accounts = upserted.accounts;
    persistVault();
    recomputeActive();

    if (upserted.alreadyLinked) {
      const who = upserted.account.email || upserted.account.label;
      setError(
        isPl()
          ? `Przeglądarka zalogowała istniejące konto (${who}) — zaktualizowano tokeny. Wyloguj się z chatgpt.com, aby dodać inne.`
          : `Browser signed into existing account (${who}) — tokens updated. Sign out of chatgpt.com to add a different one.`
      );
    } else {
      setStatus(isPl() ? `Połączono: ${upserted.account.label}` : `Connected: ${upserted.account.label}`);
    }

    await refreshAccounts([upserted.account.id]);
    scheduleNextReset();
    return true;
  } catch (err) {
    if (!controller.signal.aborted) {
      setError(err instanceof Error ? err.message : String(err));
    }
    return false;
  } finally {
    if (oauthAbortController === controller) {
      oauthAbortController = null;
      loggingInSlotId = null;
      isLoggingInNew = false;
      emitState();
    }
  }
}

async function performCodexSwitch(accountId: string): Promise<void> {
  const target = accounts.find((a) => a.id === accountId);
  if (!target) return;
  if (!target.rawAuthJson) {
    await startOAuth({ slotId: target.id, switchImmediately: true });
    return;
  }
  try {
    await withChatGPTRestart(settings.restartChatGPTOnSwitch, async () => {
      accounts = switchToAccount(accountId, accounts);
    });
    persistVault();
    recomputeActive();
    setStatus(isPl() ? `Przełączono na ${target.label}` : `Switched to ${target.label}`);
  } catch (err) {
    setError(err instanceof Error ? err.message : String(err));
  }
}

function updateTrayMenu(): void {
  if (!tray) return;
  const active = accounts.find((a) => a.id === activeAccountId) ?? null;
  const activePct = active?.cachedUsage?.primaryWindow
    ? `${Math.round(remainingPercent(active.cachedUsage.primaryWindow.usedPercent))}%`
    : null;

  if (process.platform === "darwin") {
    tray.setTitle(activePct ? ` ${activePct}` : "");
  }
  tray.setToolTip(active ? `Orchestrator · ${active.label}${activePct ? ` (${activePct})` : ""}` : "Orchestrator");

  const ordered = orderAccounts(accounts, settings.sortMode);
  const accountItems: Electron.MenuItemConstructorOptions[] = ordered.map((account) => {
    const isCurrent = account.id === activeAccountId;
    const pct = account.cachedUsage?.primaryWindow
      ? `${Math.round(remainingPercent(account.cachedUsage.primaryWindow.usedPercent))}%`
      : account.rawAuthJson ? "—" : "OAuth";
    return {
      label: `${isCurrent ? "● " : ""}${account.label} (${pct})`,
      enabled: !isCurrent,
      click: () => void performCodexSwitch(account.id)
    };
  });

  const menu = Menu.buildFromTemplate([
    { label: isPl() ? "Otwórz Orchestrator" : "Open Orchestrator", click: showMainWindow },
    { type: "separator" },
    ...(accountItems.length > 0
      ? accountItems
      : [{ label: isPl() ? "Brak kont Codex" : "No Codex accounts", enabled: false }]),
    { type: "separator" },
    { label: isPl() ? "Odśwież limity" : "Refresh limits", click: () => void refreshAll() },
    {
      label: isPl() ? "Zakończ" : "Quit",
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function applyWindowThemeOverlay(): void {
  if (!mainWindow || mainWindow.isDestroyed() || process.platform !== "win32") return;
  const dark =
    settings.theme === "dark" || (settings.theme === "system" && nativeTheme.shouldUseDarkColors);
  mainWindow.setTitleBarOverlay({
    color: dark ? "#161719" : "#f0f0ef",
    symbolColor: dark ? "#e7e9eb" : "#202020",
    height: 44
  });
}

function createMainWindow(): void {
  const dark =
    settings.theme === "dark" || (settings.theme === "system" && nativeTheme.shouldUseDarkColors);

  mainWindow = new BrowserWindow({
    width: 980,
    height: 660,
    minWidth: 740,
    minHeight: 500,
    show: false,
    backgroundColor: dark ? "#111214" : "#fafafa",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(process.platform === "win32"
      ? {
          titleBarOverlay: {
            color: dark ? "#161719" : "#f0f0ef",
            symbolColor: dark ? "#e7e9eb" : "#202020",
            height: 44
          }
        }
      : { trafficLightPosition: { x: 14, y: 15 } }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

function registerIpc(): void {
  ipcMain.handle("state:get", () => buildState());

  ipcMain.handle("accounts:add-placeholders", (_event, entries: PlaceholderInput[]) => {
    const result = addPlaceholderAccounts(accounts, entries);
    accounts = result.accounts;
    persistVault();
    setStatus(isPl() ? `Dodano: ${result.added}` : `Added: ${result.added}`);
    return { added: result.added };
  });

  ipcMain.handle("accounts:import-current", async (_event, label?: string) => {
    const raw = readLiveAuthJson();
    if (!raw) {
      setError(isPl() ? `Brak pliku ${getCodexAuthPath()}.` : `Missing ${getCodexAuthPath()}.`);
      return false;
    }
    try {
      const upserted = upsertAccountFromAuthJson(accounts, raw, { preferredLabel: label });
      accounts = upserted.accounts;
      persistVault();
      recomputeActive();
      setStatus(isPl() ? `Zapisano: ${upserted.account.label}` : `Saved: ${upserted.account.label}`);
      await refreshAccounts([upserted.account.id]);
      scheduleNextReset();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle("accounts:import-file", async (_event, label?: string) => {
    const result = await dialog.showOpenDialog({
      title: isPl() ? "Wybierz plik auth.json" : "Select auth.json",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || result.filePaths.length === 0) return false;
    try {
      const raw = fs.readFileSync(result.filePaths[0], "utf8");
      const upserted = upsertAccountFromAuthJson(accounts, raw, { preferredLabel: label });
      accounts = upserted.accounts;
      persistVault();
      recomputeActive();
      setStatus(isPl() ? `Zapisano: ${upserted.account.label}` : `Saved: ${upserted.account.label}`);
      await refreshAccounts([upserted.account.id]);
      scheduleNextReset();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle(
    "accounts:oauth-login",
    async (_event, options: { slotId?: string | null; label?: string | null; switchImmediately?: boolean }) => {
      return startOAuth(options);
    }
  );

  ipcMain.handle("accounts:oauth-cancel", () => {
    oauthAbortController?.abort();
  });

  ipcMain.handle("accounts:switch", async (_event, accountId: string) => {
    await performCodexSwitch(accountId);
  });

  ipcMain.handle("accounts:refresh-one", async (_event, accountId: string) => {
    errorMessage = null;
    await refreshAccounts([accountId]);
    scheduleNextReset();
  });

  ipcMain.handle("accounts:refresh-all", async () => {
    await refreshAll();
  });

  ipcMain.handle("accounts:warmup", async (_event, accountId: string) => {
    await warmupSingleAccount(accountId);
  });

  ipcMain.handle("accounts:rename", (_event, accountId: string, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return;
    accounts[idx] = { ...accounts[idx], label: trimmed };
    persistVault();
    emitState();
  });

  ipcMain.handle("accounts:set-email", (_event, accountId: string, email: string) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return;
    accounts[idx] = { ...accounts[idx], email: email.trim() };
    persistVault();
    emitState();
  });

  ipcMain.handle("accounts:toggle-warmup", (_event, accountId: string, enabled: boolean) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return;
    accounts[idx] = { ...accounts[idx], warmupEnabled: enabled };
    persistVault();
    emitState();
  });

  ipcMain.handle("accounts:export", async (_event, accountId: string) => {
    const target = accounts.find((a) => a.id === accountId);
    if (!target || !target.rawAuthJson) return false;
    const safeName = target.label.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "codex-account";
    const result = await dialog.showSaveDialog({
      title: isPl() ? "Eksportuj auth.json" : "Export auth.json",
      defaultPath: `${safeName}.auth.json`,
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || !result.filePath) return false;
    try {
      writeFileSecureAtomic(result.filePath, target.rawAuthJson);
      setStatus(isPl() ? "Wyeksportowano auth.json" : "Exported auth.json");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle("accounts:delete", (_event, accountId: string) => {
    const target = accounts.find((a) => a.id === accountId);
    accounts = accounts.filter((a) => a.id !== accountId);
    persistVault();
    recomputeActive();
    scheduleNextReset();
    if (target) setStatus(isPl() ? `Usunięto: ${target.label}` : `Removed: ${target.label}`);
    else emitState();
  });

  // Claude handlers
  ipcMain.handle("claude:add-placeholders", (_event, entries: PlaceholderInput[]) => {
    const result = addClaudePlaceholders(claudeAccounts, entries);
    claudeAccounts = result.accounts;
    persistVault();
    setStatus(isPl() ? `Dodano: ${result.added}` : `Added: ${result.added}`);
    return { added: result.added };
  });

  ipcMain.handle("claude:import-current", async (_event, label?: string) => {
    const raw = readLiveClaudeCredentials();
    if (!raw) {
      setError(isPl() ? "Brak lokalnych poświadczeń Claude Code." : "No local Claude Code credentials found.");
      return false;
    }
    try {
      const upserted = upsertClaudeAccount(claudeAccounts, raw, { preferredLabel: label });
      claudeAccounts = upserted.accounts;
      persistVault();
      recomputeActive();
      setStatus(isPl() ? `Zapisano: ${upserted.account.label}` : `Saved: ${upserted.account.label}`);
      await refreshClaudeAccounts([upserted.account.id]);
      scheduleNextReset();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle("claude:import-file", async (_event, label?: string) => {
    const result = await dialog.showOpenDialog({
      title: isPl() ? "Wybierz plik poświadczeń Claude" : "Select Claude credentials JSON",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }]
    });
    if (result.canceled || result.filePaths.length === 0) return false;
    try {
      const raw = fs.readFileSync(result.filePaths[0], "utf8");
      const upserted = upsertClaudeAccount(claudeAccounts, raw, { preferredLabel: label });
      claudeAccounts = upserted.accounts;
      persistVault();
      recomputeActive();
      setStatus(isPl() ? `Zapisano: ${upserted.account.label}` : `Saved: ${upserted.account.label}`);
      await refreshClaudeAccounts([upserted.account.id]);
      scheduleNextReset();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  });

  ipcMain.handle("claude:switch", async (_event, accountId: string) => {
    const target = claudeAccounts.find((a) => a.id === accountId);
    if (!target || !target.rawCredentialsJson) {
      openTerminalCommand("claude login");
      return;
    }
    try {
      await writeLiveClaudeCredentials(target.rawCredentialsJson);
      recomputeActive();
      setStatus(isPl() ? `Przełączono na ${target.label}` : `Switched to ${target.label}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  });

  ipcMain.handle("claude:refresh-one", async (_event, accountId: string) => {
    errorMessage = null;
    await refreshClaudeAccounts([accountId]);
    scheduleNextReset();
  });

  ipcMain.handle("claude:rename", (_event, accountId: string, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const idx = claudeAccounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return;
    claudeAccounts[idx] = { ...claudeAccounts[idx], label: trimmed };
    persistVault();
    emitState();
  });

  ipcMain.handle("claude:delete", (_event, accountId: string) => {
    const target = claudeAccounts.find((a) => a.id === accountId);
    claudeAccounts = claudeAccounts.filter((a) => a.id !== accountId);
    persistVault();
    recomputeActive();
    scheduleNextReset();
    if (target) setStatus(isPl() ? `Usunięto: ${target.label}` : `Removed: ${target.label}`);
    else emitState();
  });

  ipcMain.handle("claude:open-login", () => {
    openTerminalCommand("claude login");
  });

  ipcMain.handle("antigravity:refresh", async () => {
    await refreshAntigravity();
  });

  ipcMain.handle("antigravity:open-login", () => {
    openTerminalCommand("agy login");
  });

  ipcMain.handle("settings:update", (_event, patch: Partial<AppSettings>) => {
    const prevPolicy = settings.refreshPolicy;
    const prevWarmup = settings.warmupMode;
    const prevHour = settings.dailyWarmupHour;
    const prevMin = settings.dailyWarmupMinute;
    const prevTheme = settings.theme;

    settings = { ...settings, ...patch };
    persistVault();

    if (settings.refreshPolicy !== prevPolicy) scheduleNextReset();
    if (
      settings.warmupMode !== prevWarmup ||
      settings.dailyWarmupHour !== prevHour ||
      settings.dailyWarmupMinute !== prevMin
    ) {
      scheduleDailyWarmup();
    }
    if (settings.theme !== prevTheme) applyWindowThemeOverlay();
    emitState();
  });

  ipcMain.handle("error:clear", () => {
    setError(null);
  });
}

function openTerminalCommand(command: string): void {
  if (process.platform === "darwin") {
    spawn("osascript", ["-e", `tell application "Terminal" to do script "${command}"`, "-e", 'tell application "Terminal" to activate'], {
      detached: true,
      stdio: "ignore"
    }).unref();
  } else if (process.platform === "win32") {
    spawn("cmd.exe", ["/c", "start", "cmd", "/k", command], {
      detached: true,
      stdio: "ignore"
    }).unref();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);

  app.whenReady().then(() => {
    const vault = loadVault();
    accounts = vault.accounts;
    claudeAccounts = vault.claudeAccounts ?? [];
    settings = vault.settings;

    if (syncLiveAccount()) persistVault();

    recomputeActive();
    registerIpc();

    tray = new Tray(createTrayIcon());
    tray.on("double-click", showMainWindow);
    updateTrayMenu();

    createMainWindow();
    scheduleDailyWarmup();
    void refreshStartupNeeded();
  });

  app.on("before-quit", () => {
    isQuitting = true;
    oauthAbortController?.abort();
    if (resetTimer) clearTimeout(resetTimer);
    if (dailyWarmupTimer) clearTimeout(dailyWarmupTimer);
    if (statusTimer) clearTimeout(statusTimer);
  });

  app.on("activate", showMainWindow);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !tray) {
      app.quit();
    }
  });
}
