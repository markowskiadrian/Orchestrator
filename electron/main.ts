import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, powerSaveBlocker, screen, shell, Tray } from "electron";
import { autoUpdater } from "electron-updater";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountDisplayName } from "./core/account-display";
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
import {
  createIdleForecastSnapshot,
  evaluateBurnReminder,
  fetchCodexResetForecast,
  FORECAST_REFRESH_INTERVAL_MS,
  MIN_FORECAST_POLL_MS
} from "./core/codex-reset-forecast";
import { fetchCodexUsage } from "./core/codex-usage";
import { getMcpScriptPath } from "./core/hub-integrations";
import { HubManager } from "./core/hub-manager";
import { createEmptyHubState, type HubAgentSource, type HubAgentTarget, type HubMessage, type HubMessageKind, type HubTaskInput, type HubTaskRequest } from "./core/hub-types";
import {
  orderWithJitterShuffle,
  randomJitterMs,
  runSequentiallyWithJitter,
  WARMUP_JITTER_MAX_MS,
  WARMUP_JITTER_MIN_MS
} from "./core/jitter";
import { runCodexOAuthLogin, runCodexWarmup, waitForNetworkReady } from "./core/oauth-warmup";
import {
  CATCH_UP_GRACE_MS,
  computeWakePollDelayMs,
  HOLD_AWAKE_LEAD_MS,
  needsWarmupWakeSync,
  resolveWarmupTarget,
  shouldDeferAfterResetWarmup,
  shouldHoldAwakeForSlot,
  syncMacosWarmupWake
} from "./core/warmup-wake";
import {
  accountsNeedingStartupRefresh,
  nextScheduledResetCheck,
  orderAccounts,
  planScheduledWarmup,
  remainingPercent,
  resolveUsageResetMs,
  selectAfterResetWarmupIds,
  WARMUP_IMMINENT_WAIT_MS,
  warmupFollowupWaitUntilMs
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
  ActiveView,
  AntigravitySnapshot,
  AppSettings,
  AppUpdateState,
  BurnAlertLevel,
  ClaudeAccount,
  CodexAccount,
  CodexResetForecastSnapshot,
  OrchestratorState,
  PlaceholderInput,
  UsageAnalyticsSnapshot,
  WidgetMode
} from "./core/types";
import { createEmptyUsageAnalytics, scanLocalUsageAnalytics } from "./core/usage-analytics";
import { checkGitHubLatestRelease, createInitialUpdateState, GITHUB_RELEASES_PAGE } from "./core/updater";
import {
  addPlaceholderAccounts,
  getDefaultVaultPath,
  loadVault,
  saveVault,
  upsertAccountFromAuthJson,
  writeFileSecureAtomic
} from "./core/vault";
import { writeWidgetSnapshot } from "./core/widget-snapshot";

const WARMUP_COOLDOWN_MS = 30 * 60_000;
const WARMUP_USAGE_STALE_MS = 2 * 60_000;
const WARMUP_SLOT_MAX_RETRIES = 2;
const WARMUP_SLOT_RETRY_DELAY_MS = 60_000;
const RESET_REFRESH_RETRY_DELAY_MS = 60_000;
const CAFFEINATE_TIMEOUT_SEC = 900;
const CAFFEINATE_RENEW_AFTER_MS = 5 * 60_000;
const WARMUP_LOG_MAX_LINES = 250;
const WIDGET_RELOAD_THROTTLE_MS = 5_000;
const WIDGET_SIZES: Record<WidgetMode, { width: number; height: number }> = {
  minimal: { width: 228, height: 40 },
  compact: { width: 372, height: 176 },
  advanced: { width: 372, height: 488 }
};

let mainWindow: BrowserWindow | null = null;
let widgetWindow: BrowserWindow | null = null;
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
let resetForecast: CodexResetForecastSnapshot = createIdleForecastSnapshot();
let isRefreshingForecast = false;
let lastForecastAttemptMs = 0;
let lastNotifiedBurnLevel: BurnAlertLevel = "none";
let usageAnalytics: UsageAnalyticsSnapshot = createEmptyUsageAnalytics("idle");
let isRefreshingAnalytics = false;

const canAutoInstallUpdates = app.isPackaged && process.platform === "win32";
let updateState: AppUpdateState = createInitialUpdateState(app.getVersion(), canAutoInstallUpdates);
let updaterConfigured = false;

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
let forecastTimer: NodeJS.Timeout | null = null;
let dailyWarmupTimer: NodeJS.Timeout | null = null;
let widgetSaveTimer: NodeJS.Timeout | null = null;
let lastWarmupSlotMs = 0;
let dailyWarmupInProgress = false;
let dailyWarmupRetryTargetMs = 0;
let dailyWarmupRetryCount = 0;
let dailyWarmupRetryNotBeforeMs = 0;
let resetCheckInProgress = false;
let resetRetryNotBeforeMs = 0;
let warmupPowerBlockerId: number | null = null;
let warmupCaffeinateProc: ChildProcess | null = null;
let warmupCaffeinateStartedAtMs = 0;
const warmupWakeReasons = new Set<string>();

function getWarmupWakeStateFile(): string {
  return path.join(app.getPath("userData"), "warmup-wake.json");
}

function logWarmupEvent(message: string): void {
  try {
    const file = path.join(app.getPath("userData"), "warmup.log");
    const line = `${new Date().toISOString()} ${message}`;
    const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
    existing.push(line);
    const trimmed = existing.length > WARMUP_LOG_MAX_LINES ? existing.slice(-WARMUP_LOG_MAX_LINES) : existing;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${trimmed.join("\n")}\n`, "utf8");
  } catch {
    /* diagnostic log is best-effort */
  }
}

function spawnWarmupCaffeinate(): void {
  if (process.platform !== "darwin") return;
  try {
    // -s holds PreventSystemSleep on AC so a closed-lid wake stays up past Clamshell Sleep.
    // -w ties lifetime to this process; -t is a generous safety cap renewed across long batches.
    const prev = warmupCaffeinateProc;
    const proc = spawn(
      "/usr/bin/caffeinate",
      ["-i", "-s", "-t", String(CAFFEINATE_TIMEOUT_SEC), "-w", String(process.pid)],
      {
        stdio: "ignore",
        detached: false
      }
    );
    proc.on("error", () => {
      if (warmupCaffeinateProc === proc) {
        warmupCaffeinateProc = null;
        warmupCaffeinateStartedAtMs = 0;
      }
    });
    proc.on("exit", () => {
      if (warmupCaffeinateProc === proc) {
        warmupCaffeinateProc = null;
        warmupCaffeinateStartedAtMs = 0;
      }
    });
    warmupCaffeinateProc = proc;
    warmupCaffeinateStartedAtMs = Date.now();
    // Kill any older instance only after the replacement is spawned so there is zero gap.
    if (prev && prev !== proc) {
      try {
        prev.kill();
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* fallback to Electron powerSaveBlocker */
  }
}

function acquireWarmupWakeLock(reason: string): void {
  warmupWakeReasons.add(reason);
  if (warmupPowerBlockerId === null) {
    warmupPowerBlockerId = powerSaveBlocker.start("prevent-app-suspension");
  }
  if (
    process.platform === "darwin" &&
    (!warmupCaffeinateProc || Date.now() - warmupCaffeinateStartedAtMs >= CAFFEINATE_RENEW_AFTER_MS)
  ) {
    spawnWarmupCaffeinate();
  }
}

function releaseWarmupWakeLock(reason?: string): void {
  if (reason) {
    warmupWakeReasons.delete(reason);
  } else {
    warmupWakeReasons.clear();
  }
  if (warmupWakeReasons.size > 0) return;

  if (warmupPowerBlockerId !== null) {
    try {
      powerSaveBlocker.stop(warmupPowerBlockerId);
    } catch {
      /* ignore */
    }
    warmupPowerBlockerId = null;
  }
  if (warmupCaffeinateProc) {
    try {
      warmupCaffeinateProc.kill();
    } catch {
      /* ignore */
    }
    warmupCaffeinateProc = null;
    warmupCaffeinateStartedAtMs = 0;
  }
}

function dailyWarmupEnabled(): boolean {
  return settings.warmupMode === "dailyTime" || settings.warmupMode === "both";
}

function afterResetWarmupEnabled(): boolean {
  return settings.warmupMode === "afterFiveHourReset" || settings.warmupMode === "both";
}

function syncWarmupWake(force: boolean): void {
  void syncMacosWarmupWake(
    dailyWarmupEnabled(),
    settings.dailyWarmupHour,
    settings.dailyWarmupMinute,
    getWarmupWakeStateFile(),
    force
  );
}

async function sleepInterruptible(ms: number): Promise<void> {
  if (ms <= 0 || isQuitting) return;
  const deadline = Date.now() + ms;
  while (!isQuitting) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, Math.min(2_000, remaining)));
  }
}
let lastWidgetSnapshotHash = "";
let lastWidgetReloadAtMs = 0;
let hubManager: HubManager | null = null;

function isPl(): boolean {
  return settings?.language === "pl";
}

function getProfileName(): string {
  try {
    return os.userInfo().username || "Local";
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

function findNativeWidgetApp(): string | null {
  if (process.platform !== "darwin") return null;
  const home = os.homedir();
  const candidates = [
    path.join(home, "Applications", "OrchestratorWidgets.app"),
    "/Applications/OrchestratorWidgets.app",
    path.resolve(process.cwd(), "release", "OrchestratorWidgets.app")
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function reloadNativeWidgetsQuietly(snapshotJson: string): void {
  if (process.platform !== "darwin") return;
  const now = Date.now();
  const hashKey = snapshotJson.replace(/"generatedAt":\s*"[^"]+"/, "");
  if (hashKey === lastWidgetSnapshotHash) return;
  if (now - lastWidgetReloadAtMs < WIDGET_RELOAD_THROTTLE_MS) return;

  const helperApp = findNativeWidgetApp();
  if (!helperApp) return;
  const bin = path.join(helperApp, "Contents", "MacOS", "OrchestratorWidgets");
  if (!fs.existsSync(bin)) return;

  lastWidgetSnapshotHash = hashKey;
  lastWidgetReloadAtMs = now;
  try {
    spawn(bin, ["--reload-widgets"], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // Ignore reload spawn issues so the main app stays unaffected.
  }
}

function getAllResetCandidates() {
  return [
    ...accounts.map((a) => ({
      id: a.id,
      label: accountDisplayName(a, settings?.maskEmails ?? false),
      isLinked: Boolean(a.rawAuthJson),
      cachedUsage: a.cachedUsage
    })),
    ...claudeAccounts.map((a) => ({
      id: `claude:${a.id}`,
      label: accountDisplayName(a, settings?.maskEmails ?? false),
      isLinked: Boolean(a.rawCredentialsJson),
      cachedUsage: a.cachedUsage
    }))
  ];
}

function buildState(): OrchestratorState {
  const orderedCodex = orderAccounts(accounts, settings.sortMode);
  const orderedClaude = orderAccounts(claudeAccounts, settings.sortMode);
  const authPath = getCodexAuthPath();
  const burnReminder = evaluateBurnReminder(resetForecast, orderedCodex, activeAccountId, settings);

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
    resetForecast,
    isRefreshingForecast,
    usageAnalytics,
    isRefreshingAnalytics,
    burnReminder,
    widgetOpen: Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible()),
    updateState,
    isRefreshing,
    refreshingAccountIds: [...refreshingAccountIds],
    refreshingClaudeIds: [...refreshingClaudeIds],
    isRefreshingAntigravity,
    warmingAccountIds: [...warmingAccountIds],
    loggingInSlotId,
    isLoggingInNew,
    hub: hubManager ? hubManager.getState() : createEmptyHubState("init", getHubDisplayName(), getMcpScriptPath()),
    statusMessage,
    errorMessage
  };
}

function getHubDisplayName(): string {
  const custom = settings?.hubDisplayName?.trim();
  if (custom) return custom;
  const profile = settings?.profileName?.trim();
  if (profile) return profile;
  return getProfileName();
}

function getMcpBundleSourcePath(): string {
  const direct = path.join(__dirname, "hub-mcp.cjs");
  const unpacked = direct.replace("app.asar", "app.asar.unpacked");
  if (unpacked !== direct && fs.existsSync(unpacked)) return unpacked;
  return direct;
}

function notifyHubMessage(msg: HubMessage): void {
  if (!settings?.hubNotifications || !Notification.isSupported()) return;
  const title = msg.kind === "blocked"
    ? (isPl() ? `Agent Hub: blokada (${msg.senderName})` : `Agent Hub: blocked (${msg.senderName})`)
    : (isPl() ? `Agent Hub: przekazanie (${msg.senderName})` : `Agent Hub: handoff (${msg.senderName})`);
  const body = msg.branch ? `[${msg.branch}] ${msg.text}` : msg.text;
  const notification = new Notification({ title, body: body.slice(0, 200) });
  notification.on("click", () => showMainWindow("hub"));
  notification.show();
}

function notifyHubTask(task: HubTaskRequest): void {
  if (!Notification.isSupported()) return;
  const title = task.autoApproved
    ? (isPl()
        ? `Agent Hub: auto-uruchomienie ${task.targetAgent} (${task.fromPeerName})`
        : `Agent Hub: auto-running ${task.targetAgent} (${task.fromPeerName})`)
    : (isPl()
        ? `Agent Hub: prośba o zadanie od ${task.fromPeerName}`
        : `Agent Hub: task request from ${task.fromPeerName}`);
  const body = `${task.targetAgent}: ${task.prompt.slice(0, 160)}`;
  const notification = new Notification({ title, body });
  notification.on("click", () => showMainWindow("hub"));
  notification.show();
}

function emitState(): void {
  const state = buildState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("state:changed", state);
  }
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send("state:changed", state);
  }
  const snapshotJson = writeWidgetSnapshot(state);
  reloadNativeWidgetsQuietly(snapshotJson);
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

function maybeNotifyBurnAlert(): void {
  if (!settings.resetBurnAlertsEnabled || !Notification.isSupported()) return;
  const reminder = evaluateBurnReminder(resetForecast, accounts, activeAccountId, settings);
  const rank: Record<BurnAlertLevel, number> = { none: 0, watch: 1, burnSoon: 2, burnNow: 3 };
  if (rank[reminder.level] <= rank[lastNotifiedBurnLevel]) {
    if (rank[reminder.level] < 2) lastNotifiedBurnLevel = reminder.level;
    return;
  }

  if (reminder.level === "burnNow" || reminder.level === "burnSoon") {
    lastNotifiedBurnLevel = reminder.level;
    const prob = reminder.effectiveProb24h ?? 0;
    const title = reminder.level === "burnNow"
      ? (isPl() ? "Reset Codex bardzo blisko" : "Codex reset likely soon")
      : (isPl() ? "Warto zużyć limit Codex" : "Consider using Codex quota");
    const body = isPl()
      ? `Prawdopodobieństwo 24h: ${prob}% · ${reminder.accountsWithHeadroom} kont z zapasem.`
      : `24h probability: ${prob}% · ${reminder.accountsWithHeadroom} account(s) with headroom.`;
    const notification = new Notification({ title, body });
    notification.on("click", () => showMainWindow("codex"));
    notification.show();
  }
}

async function refreshResetForecast(force: boolean = false): Promise<void> {
  if (isRefreshingForecast) return;
  if (!settings.resetForecastEnabled && !force) return;
  const now = Date.now();
  if (!force && now - lastForecastAttemptMs < MIN_FORECAST_POLL_MS) return;

  lastForecastAttemptMs = now;
  isRefreshingForecast = true;
  emitState();

  try {
    resetForecast = await fetchCodexResetForecast();
    maybeNotifyBurnAlert();
  } catch (err) {
    resetForecast = {
      ...resetForecast,
      status: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
      fetchedAt: new Date().toISOString()
    };
  } finally {
    isRefreshingForecast = false;
    emitState();
  }
}

function scheduleForecastRefresh(): void {
  if (forecastTimer) {
    clearInterval(forecastTimer);
    forecastTimer = null;
  }
  if (!settings.resetForecastEnabled) return;
  forecastTimer = setInterval(() => {
    void refreshResetForecast(false);
  }, FORECAST_REFRESH_INTERVAL_MS);
}

function isDailySlotImminent(now: Date = new Date()): boolean {
  if (!dailyWarmupEnabled()) return false;
  const { slot, dueNow } = resolveWarmupTarget(
    now,
    settings.dailyWarmupHour,
    settings.dailyWarmupMinute,
    lastWarmupSlotMs
  );
  return dueNow || shouldHoldAwakeForSlot(now, slot);
}

function scheduleNextReset(): void {
  if (resetTimer) {
    clearTimeout(resetTimer);
    resetTimer = null;
  }
  if (resetCheckInProgress) return;

  const next = nextScheduledResetCheck(getAllResetCandidates(), settings.refreshPolicy);
  if (!next) {
    releaseWarmupWakeLock("reset-lead");
    return;
  }

  const nowMs = Date.now();
  const scheduledMs = Date.parse(next.date);
  const inOfflineBackoff = resetRetryNotBeforeMs > nowMs;
  const targetMs = Math.max(scheduledMs, resetRetryNotBeforeMs);
  const remainingMs = targetMs - nowMs;
  const codexDue = next.accountIds.filter((id) => !id.startsWith("claude:"));
  const willDeferWarmup =
    dailyWarmupEnabled() &&
    shouldDeferAfterResetWarmup(new Date(targetMs), settings.dailyWarmupHour, settings.dailyWarmupMinute).defer;

  if (
    afterResetWarmupEnabled() &&
    !willDeferWarmup &&
    !inOfflineBackoff &&
    codexDue.length > 0 &&
    remainingMs <= HOLD_AWAKE_LEAD_MS
  ) {
    acquireWarmupWakeLock("reset-lead");
  } else {
    releaseWarmupWakeLock("reset-lead");
  }

  const delay = computeWakePollDelayMs(remainingMs, remainingMs <= 0);
  const dueIds = next.accountIds;

  resetTimer = setTimeout(async () => {
    if (isQuitting) return;
    const fireNow = Date.now();
    if (fireNow < targetMs) {
      scheduleNextReset();
      return;
    }
    if (dailyWarmupInProgress) {
      // Daily warmup holds the lock and calls scheduleNextReset() when done.
      resetTimer = setTimeout(() => scheduleNextReset(), 15_000);
      return;
    }

    const codexIds = dueIds.filter((id) => !id.startsWith("claude:"));
    const claudeIds = dueIds.filter((id) => id.startsWith("claude:")).map((id) => id.slice(7));
    const deferCodexToDaily = codexIds.length > 0 && isDailySlotImminent(new Date(fireNow));
    const effectiveCodexIds = deferCodexToDaily ? [] : codexIds;

    if (effectiveCodexIds.length === 0 && claudeIds.length === 0) {
      // Imminent daily warmup will refresh & warm all Codex accounts together in <=2 min.
      resetTimer = setTimeout(() => scheduleNextReset(), 15_000);
      return;
    }

    const deferWarmupNow =
      dailyWarmupEnabled() &&
      shouldDeferAfterResetWarmup(new Date(fireNow), settings.dailyWarmupHour, settings.dailyWarmupMinute).defer;

    resetCheckInProgress = true;
    const holdLock = afterResetWarmupEnabled() && !deferWarmupNow && effectiveCodexIds.length > 0;
    if (holdLock) acquireWarmupWakeLock("reset-run");
    releaseWarmupWakeLock("reset-lead");

    try {
      if (effectiveCodexIds.length > 0) {
        const net = await waitForNetworkReady({ timeoutMs: 25_000, shouldStop: () => isQuitting });
        if (!net.ok) {
          logWarmupEvent(
            `reset-check: network unavailable (${net.lastError ?? "unknown"}) for ${effectiveCodexIds.length} account(s), retrying in 60s`
          );
          resetRetryNotBeforeMs = Date.now() + RESET_REFRESH_RETRY_DELAY_MS;
          return;
        }
      }

      const [codexRefresh] = await Promise.all([
        effectiveCodexIds.length > 0 ? refreshAccounts(effectiveCodexIds) : Promise.resolve({ succeededIds: [], failedIds: [] }),
        claudeIds.length > 0 ? refreshClaudeAccounts(claudeIds) : Promise.resolve()
      ]);

      if (codexRefresh.failedIds.length > 0) {
        logWarmupEvent(`reset-check: refresh failed for ${codexRefresh.failedIds.length} account(s), retrying in 60s`);
        resetRetryNotBeforeMs = Date.now() + RESET_REFRESH_RETRY_DELAY_MS;
      } else {
        resetRetryNotBeforeMs = 0;
      }

      if (codexRefresh.succeededIds.length > 0) {
        await evaluateAfterResetWarmup(codexRefresh.succeededIds);
      }
    } finally {
      resetCheckInProgress = false;
      scheduleNextReset();
      if (holdLock) releaseWarmupWakeLock("reset-run");
    }
  }, delay);
}

async function runDailyWarmupSlot(targetMs: number): Promise<boolean> {
  const slotLabel = new Date(targetMs).toISOString();
  logWarmupEvent(`daily-slot start target=${slotLabel}`);

  const net = await waitForNetworkReady({ timeoutMs: 45_000, shouldStop: () => isQuitting });
  if (!net.ok) {
    logWarmupEvent(`daily-slot aborted: network unavailable (${net.lastError ?? "unknown"})`);
    return false;
  }

  // Refresh enabled accounts with missing, expired, or stale usage so resetAt is live before planning.
  const nowMs = Date.now();
  const refreshIds = accounts
    .filter((account) => {
      if (!account.warmupEnabled || !account.rawAuthJson) return false;
      if (!account.cachedUsage) return true;
      const fetchedMs = Date.parse(account.cachedUsage.fetchedAt);
      if (!Number.isFinite(fetchedMs) || nowMs - fetchedMs >= WARMUP_USAGE_STALE_MS) return true;
      const resetMs = resolveUsageResetMs(account.cachedUsage, "primary");
      return resetMs !== null && resetMs <= nowMs;
    })
    .map((account) => account.id);

  let refreshFailed = false;
  if (refreshIds.length > 0) {
    const refreshRes = await refreshAccounts(refreshIds);
    if (refreshRes.failedIds.length > 0) {
      refreshFailed = true;
      logWarmupEvent(`daily-slot pre-refresh failed for ${refreshRes.failedIds.length}/${refreshIds.length} account(s)`);
    }
  }

  if (isQuitting) return false;

  const plan = planScheduledWarmup(accounts, {
    cooldownMs: WARMUP_COOLDOWN_MS,
    nowMs: Date.now(),
    activeAccountId,
    imminentWaitMs: WARMUP_IMMINENT_WAIT_MS
  });

  logWarmupEvent(
    `daily-slot plan ready=${plan.ready.length} wait=${plan.wait.length}` +
      (plan.wait.length > 0
        ? ` waits=[${plan.wait.map((w) => `${accountDisplayName(w.account, true)}@${new Date(w.waitUntilMs).toISOString()}`).join(",")}]`
        : "")
  );

  let allSucceeded = !refreshFailed;
  let lastActionCompletedAtMs = 0;

  if (plan.ready.length > 0) {
    await runSequentiallyWithJitter(
      plan.ready,
      async (target) => {
        acquireWarmupWakeLock("daily-run");
        const ok = await warmupSingleAccount(target.id, { maxAttempts: 3, verifyWindow: true });
        if (!ok) allSucceeded = false;
        lastActionCompletedAtMs = Date.now();
      },
      {
        minMs: WARMUP_JITTER_MIN_MS,
        maxMs: WARMUP_JITTER_MAX_MS,
        shouldStop: () => isQuitting
      }
    );
  }

  for (let i = 0; i < plan.wait.length; i += 1) {
    if (isQuitting) {
      allSucceeded = false;
      break;
    }
    const item = plan.wait[i];
    acquireWarmupWakeLock("daily-run");

    const minNextMs =
      lastActionCompletedAtMs > 0
        ? lastActionCompletedAtMs + randomJitterMs(WARMUP_JITTER_MIN_MS, WARMUP_JITTER_MAX_MS)
        : 0;
    const wakeAtMs = Math.max(item.waitUntilMs, minNextMs);
    const waitMs = wakeAtMs - Date.now();
    if (waitMs > 0) {
      logWarmupEvent(
        `daily-slot waiting ${Math.round(waitMs / 1000)}s for ${accountDisplayName(item.account, true)} reset`
      );
      await sleepInterruptible(waitMs);
    }
    if (isQuitting) {
      allSucceeded = false;
      break;
    }

    acquireWarmupWakeLock("daily-run");
    const ok = await warmupSingleAccount(item.account.id, { maxAttempts: 3, verifyWindow: true });
    if (!ok) allSucceeded = false;
    lastActionCompletedAtMs = Date.now();
  }

  logWarmupEvent(`daily-slot done target=${slotLabel} ok=${allSucceeded}`);
  return allSucceeded;
}

function scheduleDailyWarmup(): void {
  if (dailyWarmupTimer) {
    clearTimeout(dailyWarmupTimer);
    dailyWarmupTimer = null;
  }
  if (!dailyWarmupEnabled()) {
    releaseWarmupWakeLock("daily-lead");
    if (!dailyWarmupInProgress) releaseWarmupWakeLock("daily-run");
    return;
  }
  if (dailyWarmupInProgress) return;

  const now = new Date();
  const { slot: target, dueNow } = resolveWarmupTarget(
    now,
    settings.dailyWarmupHour,
    settings.dailyWarmupMinute,
    lastWarmupSlotMs
  );
  const targetMs = target.getTime();
  const retryDelayMs =
    dailyWarmupRetryTargetMs === targetMs && dailyWarmupRetryNotBeforeMs > now.getTime()
      ? dailyWarmupRetryNotBeforeMs - now.getTime()
      : 0;

  // Hold PreventSystemSleep when waking before a slot, retrying, or catching up right after it.
  if (dueNow || shouldHoldAwakeForSlot(now, target)) {
    acquireWarmupWakeLock("daily-lead");
  } else {
    releaseWarmupWakeLock("daily-lead");
  }

  const effectiveRemainingMs = dueNow ? retryDelayMs : targetMs - now.getTime();
  const delay = computeWakePollDelayMs(effectiveRemainingMs, dueNow && retryDelayMs <= 0);

  dailyWarmupTimer = setTimeout(async () => {
    if (isQuitting) return;
    const fireNow = Date.now();
    const retryReady = dailyWarmupRetryTargetMs !== targetMs || fireNow >= dailyWarmupRetryNotBeforeMs;
    if ((dueNow || fireNow >= targetMs) && lastWarmupSlotMs !== targetMs && retryReady) {
      dailyWarmupInProgress = true;
      acquireWarmupWakeLock("daily-run");
      releaseWarmupWakeLock("daily-lead");
      try {
        const allSucceeded = await runDailyWarmupSlot(targetMs);
        const withinGrace = Date.now() - targetMs <= CATCH_UP_GRACE_MS;
        if (allSucceeded || !withinGrace || dailyWarmupRetryCount >= WARMUP_SLOT_MAX_RETRIES) {
          lastWarmupSlotMs = targetMs;
          dailyWarmupRetryTargetMs = 0;
          dailyWarmupRetryCount = 0;
          dailyWarmupRetryNotBeforeMs = 0;
        } else {
          dailyWarmupRetryTargetMs = targetMs;
          dailyWarmupRetryCount += 1;
          dailyWarmupRetryNotBeforeMs = Date.now() + WARMUP_SLOT_RETRY_DELAY_MS;
          logWarmupEvent(
            `daily-slot scheduling retry ${dailyWarmupRetryCount}/${WARMUP_SLOT_MAX_RETRIES} in 60s`
          );
        }
      } finally {
        dailyWarmupInProgress = false;
        scheduleNextReset();
        // Re-schedule BEFORE releasing daily-run so a pending retry acquires daily-lead
        // without dropping caffeinate to 0 and letting macOS enter Clamshell Sleep.
        scheduleDailyWarmup();
        releaseWarmupWakeLock("daily-run");
      }
      return;
    }
    scheduleDailyWarmup();
  }, delay);
}

function configureAutoUpdater(): void {
  if (updaterConfigured || !canAutoInstallUpdates) return;
  updaterConfigured = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("download-progress", (info) => {
    updateState = {
      ...updateState,
      status: "downloading",
      progress: Math.round(info.percent)
    };
    emitState();
  });

  autoUpdater.on("update-downloaded", (info) => {
    updateState = {
      ...updateState,
      status: "downloaded",
      latestVersion: info.version,
      progress: 100
    };
    emitState();
  });

  autoUpdater.on("error", (err) => {
    updateState = {
      ...updateState,
      status: "error",
      errorMessage: err.message
    };
    emitState();
  });
}

async function checkForUpdates(): Promise<void> {
  if (updateState.status === "checking" || updateState.status === "downloading") return;
  updateState = { ...updateState, status: "checking", errorMessage: null };
  emitState();

  try {
    if (canAutoInstallUpdates) {
      configureAutoUpdater();
      const result = await autoUpdater.checkForUpdates();
      const latest = result?.updateInfo?.version ?? app.getVersion();
      const available = Boolean(result && result.updateInfo.version !== app.getVersion());
      updateState = {
        ...updateState,
        status: available ? "available" : "upToDate",
        latestVersion: latest,
        releaseUrl: GITHUB_RELEASES_PAGE,
        checkedAt: new Date().toISOString()
      };
    } else {
      updateState = await checkGitHubLatestRelease(app.getVersion(), false);
    }
  } catch (err) {
    updateState = {
      ...updateState,
      status: "error",
      errorMessage: err instanceof Error ? err.message : String(err),
      checkedAt: new Date().toISOString()
    };
  }
  emitState();
}

async function downloadUpdate(): Promise<void> {
  if (!canAutoInstallUpdates) {
    const url = updateState.releaseUrl || GITHUB_RELEASES_PAGE;
    await shell.openExternal(url);
    return;
  }
  configureAutoUpdater();
  updateState = { ...updateState, status: "downloading", progress: 0, errorMessage: null };
  emitState();
  await autoUpdater.downloadUpdate();
}

function installUpdate(): void {
  if (canAutoInstallUpdates && updateState.status === "downloaded") {
    isQuitting = true;
    autoUpdater.quitAndInstall();
  }
}

async function refreshAccounts(ids: string[]): Promise<{ succeededIds: string[]; failedIds: string[] }> {
  const idSet = new Set(ids);
  const targets = orderWithJitterShuffle(
    accounts.filter((a) => idSet.has(a.id) && Boolean(a.rawAuthJson)),
    (a) => a.id === activeAccountId
  );
  if (targets.length === 0) return { succeededIds: [], failedIds: [] };

  for (const t of targets) refreshingAccountIds.add(t.id);
  emitState();

  let changed = false;
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  await runSequentiallyWithJitter(
    targets,
    async (target) => {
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
        succeededIds.push(target.id);
      } catch (err) {
        failedIds.push(target.id);
        if (targets.length === 1) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
      } finally {
        refreshingAccountIds.delete(target.id);
        emitState();
      }
    },
    { shouldStop: () => isQuitting }
  );

  for (const t of targets) refreshingAccountIds.delete(t.id);
  if (changed) persistVault();
  emitState();
  return { succeededIds, failedIds };
}

async function refreshClaudeAccounts(ids: string[]): Promise<void> {
  const idSet = new Set(ids);
  const targets = orderWithJitterShuffle(
    claudeAccounts.filter((a) => idSet.has(a.id) && Boolean(a.rawCredentialsJson)),
    (a) => a.id === activeClaudeAccountId
  );
  if (targets.length === 0) return;

  for (const t of targets) refreshingClaudeIds.add(t.id);
  emitState();

  let changed = false;
  await runSequentiallyWithJitter(
    targets,
    async (target) => {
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
        emitState();
      }
    },
    { shouldStop: () => isQuitting }
  );

  for (const t of targets) refreshingClaudeIds.delete(t.id);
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

async function refreshUsageAnalytics(): Promise<void> {
  if (!settings.usageAnalyticsEnabled) {
    usageAnalytics = createEmptyUsageAnalytics("disabled");
    isRefreshingAnalytics = false;
    emitState();
    return;
  }
  if (isRefreshingAnalytics) return;
  isRefreshingAnalytics = true;
  emitState();

  // Yield briefly so the spinner paints before reading local JSONL logs.
  await new Promise((resolve) => setTimeout(resolve, 20));
  usageAnalytics = scanLocalUsageAnalytics();
  isRefreshingAnalytics = false;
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
    refreshAntigravity(),
    settings.resetForecastEnabled ? refreshResetForecast(true) : Promise.resolve(),
    settings.usageAnalyticsEnabled ? refreshUsageAnalytics() : Promise.resolve()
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
    settings.refreshPolicy === "onReset" ? refreshAntigravity() : Promise.resolve(),
    settings.resetForecastEnabled ? refreshResetForecast(true) : Promise.resolve()
  ]);
  scheduleNextReset();
  await evaluateAfterResetWarmup();
}

async function warmupSingleAccount(
  accountId: string,
  options: { maxAttempts?: number; verifyWindow?: boolean } = {}
): Promise<boolean> {
  const { maxAttempts = 1, verifyWindow = false } = options;
  if (warmingAccountIds.has(accountId)) return false;
  const initialTarget = accounts.find((a) => a.id === accountId);
  if (!initialTarget || !initialTarget.rawAuthJson) return false;

  warmingAccountIds.add(accountId);
  emitState();

  const display = accountDisplayName(initialTarget, settings.maskEmails);
  const logLabel = accountDisplayName(initialTarget, true);
  let lastMessage = "";
  let succeeded = false;

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (isQuitting) break;
      const target = accounts.find((a) => a.id === accountId);
      if (!target || !target.rawAuthJson) break;

      const result = await runCodexWarmup(target);
      lastMessage = result.message;

      const idx = accounts.findIndex((a) => a.id === accountId);
      if (idx !== -1) {
        accounts[idx] = {
          ...accounts[idx],
          // Only record lastWarmupAt on success so failed attempts never poison cooldown.
          lastWarmupAt: result.succeeded ? new Date().toISOString() : accounts[idx].lastWarmupAt,
          lastWarmupStatus: result.message,
          rawAuthJson: result.updatedAuthJson ?? accounts[idx].rawAuthJson
        };
        if (result.updatedAuthJson && activeAccountId === accountId) {
          writeFileSecureAtomic(getCodexAuthPath(), result.updatedAuthJson);
        }
        persistVault();
      }

      if (result.succeeded) {
        succeeded = true;
        await refreshAccounts([accountId]);

        if (verifyWindow && !isQuitting) {
          const refreshed = accounts.find((a) => a.id === accountId);
          const followupUntilMs = warmupFollowupWaitUntilMs(refreshed?.cachedUsage ?? null);
          if (followupUntilMs !== null) {
            const waitMs = Math.max(0, followupUntilMs - Date.now());
            logWarmupEvent(`warmup followup for ${logLabel}: old window ends in ${Math.round(waitMs / 1000)}s`);
            await sleepInterruptible(waitMs);
            if (!isQuitting) {
              const latest = accounts.find((a) => a.id === accountId);
              if (latest && latest.rawAuthJson) {
                const followRes = await runCodexWarmup(latest);
                const latestIdx = accounts.findIndex((a) => a.id === accountId);
                if (latestIdx !== -1) {
                  accounts[latestIdx] = {
                    ...accounts[latestIdx],
                    lastWarmupAt: followRes.succeeded ? new Date().toISOString() : accounts[latestIdx].lastWarmupAt,
                    lastWarmupStatus: followRes.message,
                    rawAuthJson: followRes.updatedAuthJson ?? accounts[latestIdx].rawAuthJson
                  };
                  if (followRes.updatedAuthJson && activeAccountId === accountId) {
                    writeFileSecureAtomic(getCodexAuthPath(), followRes.updatedAuthJson);
                  }
                  persistVault();
                }
                if (followRes.succeeded) {
                  await refreshAccounts([accountId]);
                } else {
                  succeeded = false;
                  lastMessage = followRes.message;
                }
              }
            }
          }
        }

        const verifiedReset = accounts.find((a) => a.id === accountId)?.cachedUsage?.primaryWindow?.resetAt ?? "unknown";
        logWarmupEvent(`warmup ok ${logLabel} attempt=${attempt}/${maxAttempts} resetAt=${verifiedReset}`);
        break;
      }

      logWarmupEvent(`warmup fail ${logLabel} attempt=${attempt}/${maxAttempts}: ${result.message}`);
      if (attempt < maxAttempts && !isQuitting) {
        await sleepInterruptible(attempt * 4_000);
      }
    }
  } finally {
    warmingAccountIds.delete(accountId);
  }

  if (succeeded) {
    setStatus(isPl() ? `Rozgrzano: ${display}` : `Warmed up: ${display}`);
    scheduleNextReset();
  } else if (lastMessage) {
    setError(`${display}: ${lastMessage}`);
  }
  return succeeded;
}

async function warmupAccountsWithJitter(
  ids: string[],
  options: { maxAttempts?: number; verifyWindow?: boolean } = {}
): Promise<boolean> {
  const idSet = new Set(ids);
  const targets = orderWithJitterShuffle(
    accounts.filter((a) => idSet.has(a.id) && a.warmupEnabled && Boolean(a.rawAuthJson)),
    (a) => a.id === activeAccountId
  );
  if (targets.length === 0) return true;

  let allSucceeded = true;
  await runSequentiallyWithJitter(
    targets,
    async (target) => {
      const ok = await warmupSingleAccount(target.id, options);
      if (!ok) allSucceeded = false;
    },
    {
      minMs: WARMUP_JITTER_MIN_MS,
      maxMs: WARMUP_JITTER_MAX_MS,
      shouldStop: () => isQuitting
    }
  );
  return allSucceeded;
}

async function evaluateAfterResetWarmup(accountIds?: string[]): Promise<void> {
  if (!afterResetWarmupEnabled()) return;
  const eligibleIds = selectAfterResetWarmupIds(accounts, {
    cooldownMs: WARMUP_COOLDOWN_MS,
    filterIds: accountIds ?? null
  });
  if (eligibleIds.length === 0) return;

  if (dailyWarmupEnabled()) {
    const deferral = shouldDeferAfterResetWarmup(
      new Date(),
      settings.dailyWarmupHour,
      settings.dailyWarmupMinute
    );
    if (deferral.defer) {
      logWarmupEvent(
        `after-reset deferred (${deferral.reason}) until ${deferral.nextSlot.toISOString()} for ${eligibleIds.length} account(s)`
      );
      return;
    }
  }

  acquireWarmupWakeLock("after-reset-warmup");
  try {
    await warmupAccountsWithJitter(eligibleIds, { maxAttempts: 3, verifyWindow: true });
  } finally {
    releaseWarmupWakeLock("after-reset-warmup");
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
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setError(
        isPl()
          ? `Przeglądarka zalogowała istniejące konto (${who}) - zaktualizowano tokeny. Wyloguj się z chatgpt.com, aby dodać inne.`
          : `Browser signed into existing account (${who}) - tokens updated. Sign out of chatgpt.com to add a different one.`
      );
    } else {
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setStatus(isPl() ? `Połączono: ${who}` : `Connected: ${who}`);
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
  const previousActiveId = activeAccountId;
  try {
    await withChatGPTRestart(settings.restartChatGPTOnSwitch, async () => {
      accounts = switchToAccount(accountId, accounts);
    });
    persistVault();
    recomputeActive();
    const who = accountDisplayName(target, settings.maskEmails);
    setStatus(isPl() ? `Przełączono na ${who}` : `Switched to ${who}`);
    if (previousActiveId && previousActiveId !== accountId) {
      await refreshAccounts([previousActiveId]);
      scheduleNextReset();
    }
  } catch (err) {
    setError(err instanceof Error ? err.message : String(err));
  }
}

function clampWidgetPosition(pos: { x: number; y: number } | null, size: { width: number; height: number }): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().workArea;
  const fallback = {
    x: primary.x + primary.width - size.width - 20,
    y: primary.y + 20
  };
  if (!pos) return fallback;

  const targetDisplay = screen.getDisplayNearestPoint(pos).workArea;
  const x = Math.max(targetDisplay.x, Math.min(pos.x, targetDisplay.x + targetDisplay.width - size.width));
  const y = Math.max(targetDisplay.y, Math.min(pos.y, targetDisplay.y + targetDisplay.height - size.height));
  return { x: Math.round(x), y: Math.round(y) };
}

function applyWidgetAlwaysOnTop(win: BrowserWindow, enabled: boolean): void {
  if (process.platform === "darwin") {
    win.setAlwaysOnTop(enabled, "floating");
    win.setVisibleOnAllWorkspaces(enabled, { visibleOnFullScreen: false });
  } else {
    win.setAlwaysOnTop(enabled, "floating");
  }
}

function createWidgetWindow(): BrowserWindow {
  const size = WIDGET_SIZES[settings.widgetMode];
  const pos = clampWidgetPosition(settings.widgetPosition, size);

  const win = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: size.width,
    height: size.height,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: true,
    show: false,
    alwaysOnTop: settings.widgetAlwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (settings.widgetAlwaysOnTop || process.platform === "darwin") {
    applyWidgetAlwaysOnTop(win, settings.widgetAlwaysOnTop);
    if (process.platform === "darwin") {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
    }
  }

  win.once("ready-to-show", () => {
    win.showInactive();
  });

  win.on("moved", () => {
    if (widgetSaveTimer) clearTimeout(widgetSaveTimer);
    widgetSaveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const [x, y] = win.getPosition();
      settings = { ...settings, widgetPosition: { x, y } };
      persistVault();
    }, 250);
  });

  win.on("closed", () => {
    widgetWindow = null;
    if (!isQuitting) {
      settings = { ...settings, widgetVisible: false };
      persistVault();
      emitState();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(`${devUrl}#widget`);
  } else {
    void win.loadFile(path.join(__dirname, "..", "dist", "index.html"), { hash: "widget" });
  }

  widgetWindow = win;
  return win;
}

function setWidgetVisible(visible: boolean): boolean {
  if (visible) {
    if (!widgetWindow || widgetWindow.isDestroyed()) {
      createWidgetWindow();
    } else {
      widgetWindow.showInactive();
    }
    settings = { ...settings, widgetVisible: true };
  } else {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.close();
    }
    settings = { ...settings, widgetVisible: false };
  }
  persistVault();
  emitState();
  return visible;
}

function applyWidgetMode(mode: WidgetMode): void {
  settings = { ...settings, widgetMode: mode };
  persistVault();
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    const size = WIDGET_SIZES[mode];
    const [curX, curY] = widgetWindow.getPosition();
    const clamped = clampWidgetPosition({ x: curX, y: curY }, size);
    widgetWindow.setBounds({ x: clamped.x, y: clamped.y, width: size.width, height: size.height }, true);
  }
  emitState();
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
  const activeName = active ? accountDisplayName(active, settings.maskEmails) : null;
  tray.setToolTip(activeName ? `Orchestrator · ${activeName}${activePct ? ` (${activePct})` : ""}` : "Orchestrator");

  const ordered = orderAccounts(accounts, settings.sortMode);
  const accountItems: Electron.MenuItemConstructorOptions[] = ordered.map((account) => {
    const isCurrent = account.id === activeAccountId;
    const pct = account.cachedUsage?.primaryWindow
      ? `${Math.round(remainingPercent(account.cachedUsage.primaryWindow.usedPercent))}%`
      : account.rawAuthJson ? "-" : "OAuth";
    return {
      label: `${isCurrent ? "● " : ""}${accountDisplayName(account, settings.maskEmails)} (${pct})`,
      enabled: !isCurrent,
      click: () => void performCodexSwitch(account.id)
    };
  });

  const widgetOpen = Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible());

  const menu = Menu.buildFromTemplate([
    { label: isPl() ? "Otwórz Orchestrator" : "Open Orchestrator", click: () => showMainWindow() },
    { label: "Agent Hub", click: () => showMainWindow("hub") },
    {
      label: widgetOpen
        ? (isPl() ? "Ukryj widget pulpitu" : "Hide desktop widget")
        : (isPl() ? "Pokaż widget pulpitu" : "Show desktop widget"),
      click: () => setWidgetVisible(!widgetOpen)
    },
    {
      label: isPl() ? "Minimalny pasek (zawsze na wierzchu)" : "Minimal floating pill (always on top)",
      type: "checkbox",
      checked: widgetOpen && settings.widgetMode === "minimal" && settings.widgetAlwaysOnTop,
      click: () => {
        const isMinimalActive = widgetOpen && settings.widgetMode === "minimal" && settings.widgetAlwaysOnTop;
        if (isMinimalActive) {
          setWidgetVisible(false);
        } else {
          settings = { ...settings, widgetMode: "minimal", widgetAlwaysOnTop: true };
          persistVault();
          setWidgetVisible(true);
          if (widgetWindow && !widgetWindow.isDestroyed()) {
            const size = WIDGET_SIZES.minimal;
            const [curX, curY] = widgetWindow.getPosition();
            const clamped = clampWidgetPosition({ x: curX, y: curY }, size);
            widgetWindow.setBounds({ x: clamped.x, y: clamped.y, width: size.width, height: size.height }, true);
            applyWidgetAlwaysOnTop(widgetWindow, true);
          }
          emitState();
        }
      }
    },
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

function showMainWindow(view?: ActiveView): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  if (view && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("navigate:view", view);
  }
}

function applyWindowThemeOverlay(): void {
  if (!mainWindow || mainWindow.isDestroyed() || process.platform !== "win32") return;
  const dark =
    settings.theme === "dark" || (settings.theme === "system" && nativeTheme.shouldUseDarkColors);
  mainWindow.setTitleBarOverlay({
    color: dark ? "#111214" : "#f5f5f3",
    symbolColor: dark ? "#e7e9eb" : "#1f2226",
    height: 48
  });
}

function createMainWindow(): void {
  const dark =
    settings.theme === "dark" || (settings.theme === "system" && nativeTheme.shouldUseDarkColors);

  mainWindow = new BrowserWindow({
    width: 980,
    height: 680,
    minWidth: 740,
    minHeight: 500,
    show: false,
    backgroundColor: dark ? "#111214" : "#f5f5f3",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(process.platform === "win32"
      ? {
          titleBarOverlay: {
            color: dark ? "#111214" : "#f5f5f3",
            symbolColor: dark ? "#e7e9eb" : "#1f2226",
            height: 48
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
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setStatus(isPl() ? `Zapisano: ${who}` : `Saved: ${who}`);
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
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setStatus(isPl() ? `Zapisano: ${who}` : `Saved: ${who}`);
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

  ipcMain.handle("accounts:refresh-codex-all", async () => {
    errorMessage = null;
    await refreshAccounts(accounts.map((a) => a.id));
    scheduleNextReset();
    await evaluateAfterResetWarmup();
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
    const rawName = accountDisplayName(target, false);
    const safeName = rawName.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "codex-account";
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
    if (target) {
      const who = accountDisplayName(target, settings.maskEmails);
      setStatus(isPl() ? `Usunięto: ${who}` : `Removed: ${who}`);
    } else emitState();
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
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setStatus(isPl() ? `Zapisano: ${who}` : `Saved: ${who}`);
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
      const who = accountDisplayName(upserted.account, settings.maskEmails);
      setStatus(isPl() ? `Zapisano: ${who}` : `Saved: ${who}`);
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
    const previousActiveClaudeId = activeClaudeAccountId;
    try {
      await writeLiveClaudeCredentials(target.rawCredentialsJson);
      recomputeActive();
      const who = accountDisplayName(target, settings.maskEmails);
      setStatus(isPl() ? `Przełączono na ${who}` : `Switched to ${who}`);
      if (previousActiveClaudeId && previousActiveClaudeId !== accountId) {
        await refreshClaudeAccounts([previousActiveClaudeId]);
        scheduleNextReset();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  });

  ipcMain.handle("claude:refresh-one", async (_event, accountId: string) => {
    errorMessage = null;
    await refreshClaudeAccounts([accountId]);
    scheduleNextReset();
  });

  ipcMain.handle("claude:refresh-claude-all", async () => {
    errorMessage = null;
    await refreshClaudeAccounts(claudeAccounts.map((a) => a.id));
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
    if (target) {
      const who = accountDisplayName(target, settings.maskEmails);
      setStatus(isPl() ? `Usunięto: ${who}` : `Removed: ${who}`);
    } else emitState();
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

  // Forecast, widget, navigation & updater handlers
  ipcMain.handle("forecast:refresh", async () => {
    await refreshResetForecast(true);
  });

  ipcMain.handle("analytics:refresh", async () => {
    await refreshUsageAnalytics();
  });

  ipcMain.handle("widget:toggle", (_event, visible?: boolean) => {
    const current = Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible());
    return setWidgetVisible(typeof visible === "boolean" ? visible : !current);
  });

  ipcMain.handle("widget:set-mode", (_event, mode: WidgetMode) => {
    applyWidgetMode(mode);
  });

  ipcMain.handle("widget:set-pos", (_event, pos: { x: number; y: number }) => {
    settings = { ...settings, widgetPosition: pos };
    persistVault();
  });

  ipcMain.handle("widget:open-native-helper", () => {
    if (process.platform !== "darwin") {
      return {
        installed: false,
        message: isPl() ? "Natywny widget jest dostępny tylko na macOS." : "Native desktop widget is macOS-only."
      };
    }
    const state = buildState();
    const snapshotJson = writeWidgetSnapshot(state);
    const helperApp = findNativeWidgetApp();
    if (!helperApp) {
      return {
        installed: false,
        message: isPl()
          ? "Nie znaleziono OrchestratorWidgets.app - uruchom npm run build:macos-widget."
          : "OrchestratorWidgets.app not found - run npm run build:macos-widget."
      };
    }
    try {
      spawn("open", ["-a", helperApp], { detached: true, stdio: "ignore" }).unref();
      lastWidgetSnapshotHash = "";
      reloadNativeWidgetsQuietly(snapshotJson);
      return {
        installed: true,
        message: isPl()
          ? "Otwarto pomocnika widgetu. Kliknij PPM na pulpit → Edytuj widgety → Orchestrator."
          : "Widget helper opened. Right-click Desktop → Edit Widgets → Orchestrator."
      };
    } catch (err) {
      return {
        installed: false,
        message: err instanceof Error ? err.message : String(err)
      };
    }
  });

  ipcMain.handle("window:focus-main", (_event, view?: ActiveView) => {
    showMainWindow(view);
  });

  ipcMain.handle("shell:open-external", async (_event, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
      await shell.openExternal(parsed.toString());
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle("updater:check", async () => {
    await checkForUpdates();
  });

  ipcMain.handle("updater:download", async () => {
    await downloadUpdate();
  });

  ipcMain.handle("updater:install", () => {
    installUpdate();
  });

  ipcMain.handle("settings:update", (_event, patch: Partial<AppSettings>) => {
    const prevPolicy = settings.refreshPolicy;
    const prevWarmup = settings.warmupMode;
    const prevHour = settings.dailyWarmupHour;
    const prevMin = settings.dailyWarmupMinute;
    const prevTheme = settings.theme;
    const prevForecast = settings.resetForecastEnabled;
    const prevAnalytics = settings.usageAnalyticsEnabled;
    const prevWidgetMode = settings.widgetMode;
    const prevWidgetTop = settings.widgetAlwaysOnTop;

    settings = { ...settings, ...patch };
    persistVault();

    if (settings.refreshPolicy !== prevPolicy) scheduleNextReset();
    if (
      settings.warmupMode !== prevWarmup ||
      settings.dailyWarmupHour !== prevHour ||
      settings.dailyWarmupMinute !== prevMin
    ) {
      dailyWarmupRetryTargetMs = 0;
      dailyWarmupRetryCount = 0;
      dailyWarmupRetryNotBeforeMs = 0;
      scheduleDailyWarmup();
      scheduleNextReset();
      syncWarmupWake(true);
    }
    if (settings.theme !== prevTheme) applyWindowThemeOverlay();
    if (settings.resetForecastEnabled !== prevForecast) {
      scheduleForecastRefresh();
      if (settings.resetForecastEnabled) void refreshResetForecast(true);
    }
    if (settings.usageAnalyticsEnabled !== prevAnalytics) {
      void refreshUsageAnalytics();
    }
    if (settings.widgetMode !== prevWidgetMode && widgetWindow && !widgetWindow.isDestroyed()) {
      const size = WIDGET_SIZES[settings.widgetMode];
      const [curX, curY] = widgetWindow.getPosition();
      const clamped = clampWidgetPosition({ x: curX, y: curY }, size);
      widgetWindow.setBounds({ x: clamped.x, y: clamped.y, width: size.width, height: size.height }, true);
    }
    if (settings.widgetAlwaysOnTop !== prevWidgetTop && widgetWindow && !widgetWindow.isDestroyed()) {
      applyWidgetAlwaysOnTop(widgetWindow, settings.widgetAlwaysOnTop);
    }
    emitState();
  });

  ipcMain.handle("hub:start-host", async (_event, opts: { roomName: string; port?: number; password?: string }) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const result = await hubManager.startHost(opts);
    if (result.ok) {
      settings = { ...settings, hubPort: hubManager.getState().listenPort };
      persistVault();
      setStatus(isPl() ? "Uruchomiono pokój Agent Hub" : "Agent Hub room started");
    }
    return result;
  });

  ipcMain.handle("hub:join-room", async (_event, opts: { inviteOrUrl: string; roomKey?: string; password?: string }) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const result = await hubManager.joinRoom(opts);
    if (result.ok) {
      setStatus(isPl() ? "Połączono z pokojem Agent Hub" : "Joined Agent Hub room");
    }
    return result;
  });

  ipcMain.handle("hub:set-password", (_event, password: string | null) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const res = hubManager.setPassword(password);
    if (res.ok) {
      setStatus(
        password && password.trim()
          ? (isPl() ? "Zaktualizowano hasło pokoju" : "Room password updated")
          : (isPl() ? "Usunięto hasło pokoju" : "Room password removed")
      );
    }
    return res;
  });

  ipcMain.handle("hub:create-task", async (_event, input: HubTaskInput) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const res = await hubManager.createTask(input);
    if (res.ok) {
      setStatus(isPl() ? "Wysłano prośbę o zadanie" : "Task request sent");
    }
    return res;
  });

  ipcMain.handle("hub:approve-task", async (_event, opts: { taskId: string; workingDir?: string }) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const res = await hubManager.approveTask({ taskId: opts.taskId, workingDir: opts.workingDir });
    if (res.ok) {
      setStatus(isPl() ? "Zatwierdzono i uruchomiono zadanie" : "Task approved and started");
    }
    return res;
  });

  ipcMain.handle("hub:reject-task", async (_event, taskId: string) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    const res = await hubManager.rejectTask(taskId);
    if (res.ok) {
      setStatus(isPl() ? "Odrzucono zadanie" : "Task rejected");
    }
    return res;
  });

  ipcMain.handle("hub:cancel-task", async (_event, taskId: string) => {
    if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
    return hubManager.cancelTask(taskId);
  });

  ipcMain.handle("hub:pick-workspace-dir", async () => {
    const result = await dialog.showOpenDialog({
      title: isPl() ? "Wybierz folder roboczy dla zadań agenta" : "Select workspace folder for delegated tasks",
      properties: ["openDirectory", "createDirectory"]
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const chosen = result.filePaths[0];
    settings = { ...settings, hubTaskWorkspaceDir: chosen };
    persistVault();
    emitState();
    return chosen;
  });

  ipcMain.handle(
    "hub:set-peer-auto-approve",
    (_event, opts: { peerId: string; enabled: boolean; confirmationPhrase?: string }) => {
      if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
      const res = hubManager.setPeerAutoApprove(opts);
      if (res.ok) {
        setStatus(
          opts.enabled
            ? (isPl() ? "Włączono auto-zgodę dla tej sesji" : "Session auto-approve enabled")
            : (isPl() ? "Cofnięto auto-zgodę" : "Auto-approve revoked")
        );
      }
      return res;
    }
  );

  ipcMain.handle("hub:revoke-all-auto-approve", () => {
    hubManager?.revokeAllAutoApprove();
    setStatus(isPl() ? "Cofnięto wszystkie auto-zgody" : "Revoked all auto-approvals");
  });

  ipcMain.handle("hub:disconnect", async () => {
    if (!hubManager) return;
    await hubManager.disconnect();
    setStatus(isPl() ? "Rozłączono z Agent Hub" : "Disconnected from Agent Hub");
  });

  ipcMain.handle(
    "hub:send-message",
    async (
      _event,
      input: {
        text: string;
        kind?: HubMessageKind;
        agent?: HubAgentSource;
        agentLabel?: string;
        branch?: string;
        repo?: string;
        files?: string[];
        channel?: string;
      }
    ) => {
      if (!hubManager) return { ok: false, error: "Agent Hub not initialized." };
      return hubManager.sendMessage(input);
    }
  );

  ipcMain.handle("hub:clear-messages", async () => {
    if (!hubManager) return;
    await hubManager.clearMessages();
  });

  ipcMain.handle("hub:select-ip", (_event, ip: string) => {
    hubManager?.selectIp(ip);
  });

  ipcMain.handle("hub:regenerate-key", () => {
    hubManager?.regenerateKey();
    setStatus(isPl() ? "Wygenerowano nowy klucz pokoju" : "Generated a new room key");
  });

  ipcMain.handle("hub:install-integration", (_event, target: HubAgentTarget) => {
    if (!hubManager) return { ok: false, message: "Agent Hub not initialized." };
    const res = hubManager.installIntegrationTarget(target);
    if (res.ok) setStatus(res.message);
    return res;
  });

  ipcMain.handle("hub:uninstall-integration", (_event, target: HubAgentTarget) => {
    if (!hubManager) return { ok: false, message: "Agent Hub not initialized." };
    const res = hubManager.uninstallIntegrationTarget(target);
    if (res.ok) setStatus(res.message);
    return res;
  });

  ipcMain.handle("hub:refresh-integrations", () => {
    hubManager?.refreshIntegrations();
  });

  ipcMain.handle("clipboard:write", (_event, text: string, toastMessage?: string) => {
    try {
      clipboard.writeText(String(text ?? ""));
      if (toastMessage) setStatus(toastMessage);
      return true;
    } catch {
      return false;
    }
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
  app.on("second-instance", () => showMainWindow());

  app.whenReady().then(() => {
    const vault = loadVault();
    accounts = vault.accounts;
    claudeAccounts = vault.claudeAccounts ?? [];
    settings = vault.settings;

    if (syncLiveAccount()) persistVault();

    recomputeActive();
    hubManager = new HubManager({
      mcpBundleSourcePath: getMcpBundleSourcePath(),
      getPeerName: getHubDisplayName,
      getWorkspaceDir: () => settings?.hubTaskWorkspaceDir ?? "",
      onStateChange: () => emitState(),
      onIncomingNotification: notifyHubMessage,
      onTaskNotification: notifyHubTask
    });
    void hubManager.init();
    registerIpc();

    tray = new Tray(createTrayIcon());
    tray.on("double-click", () => showMainWindow());
    updateTrayMenu();

    createMainWindow();
    if (settings.widgetVisible) {
      createWidgetWindow();
    }

    scheduleDailyWarmup();
    syncWarmupWake(false);
    powerMonitor.on("resume", () => {
      logWarmupEvent("powerMonitor: resume");
      scheduleDailyWarmup();
      scheduleNextReset();
    });
    powerMonitor.on("unlock-screen", () => {
      scheduleDailyWarmup();
      scheduleNextReset();
      if (
        needsWarmupWakeSync(
          dailyWarmupEnabled(),
          settings.dailyWarmupHour,
          settings.dailyWarmupMinute,
          getWarmupWakeStateFile()
        )
      ) {
        syncWarmupWake(false);
      }
    });
    scheduleForecastRefresh();
    void refreshStartupNeeded();
    if (settings.usageAnalyticsEnabled) {
      setTimeout(() => void refreshUsageAnalytics(), 600);
    } else {
      usageAnalytics = createEmptyUsageAnalytics("disabled");
    }

    if (settings.autoCheckUpdates) {
      setTimeout(() => void checkForUpdates(), 6000);
    }
  });

  app.on("before-quit", () => {
    isQuitting = true;
    oauthAbortController?.abort();
    if (resetTimer) clearTimeout(resetTimer);
    if (forecastTimer) clearInterval(forecastTimer);
    if (dailyWarmupTimer) clearTimeout(dailyWarmupTimer);
    releaseWarmupWakeLock();
    if (statusTimer) clearTimeout(statusTimer);
    if (widgetSaveTimer) clearTimeout(widgetSaveTimer);
    void hubManager?.dispose();
  });

  app.on("activate", () => showMainWindow());

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !tray) {
      app.quit();
    }
  });
}
