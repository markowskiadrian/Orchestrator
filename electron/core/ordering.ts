import { orderWithJitterShuffle } from "./jitter";
import type { AccountSortMode, CodexAccount, CodexUsageSnapshot, RefreshPolicy, ScheduledCheckInfo } from "./types";

const RESET_BUFFER_MS = 10_000;
const GROUP_WINDOW_MS = 15_000;
const ACTIVE_STALE_MS = 5 * 60_000;

export const WARMUP_RESET_SETTLE_MS = 3_000;
export const WARMUP_IMMINENT_WAIT_MS = 5 * 60_000;
export const WARMUP_WINDOW_MATCH_TOLERANCE_MS = 120_000;
export const WARMUP_CLOCK_TICKING_MARGIN_SEC = 30;
export const WARMUP_FOLLOWUP_WINDOW_MS = 2 * 60_000;

export interface SortableQuotaItem {
  id: string;
  label: string;
  email?: string;
  cachedUsage: CodexUsageSnapshot | null;
}

export function remainingPercent(usedPercent: number): number {
  return Math.max(0, Math.min(100, 100 - usedPercent));
}

export function isUsageExhausted(usage: CodexUsageSnapshot | null): boolean {
  if (!usage) return false;
  if (usage.limitReached) return true;
  if (usage.primaryWindow && remainingPercent(usage.primaryWindow.usedPercent) <= 0) {
    return true;
  }
  return false;
}

export function isAccountExhausted(account: CodexAccount): boolean {
  return isUsageExhausted(account.cachedUsage);
}

export function resolveUsageResetMs(usage: CodexUsageSnapshot | null, which: "primary" | "secondary"): number | null {
  if (!usage) return null;
  const win = which === "primary" ? usage.primaryWindow : usage.secondaryWindow;
  if (!win) return null;
  if (win.resetAt) {
    const parsed = Date.parse(win.resetAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (win.resetAfterSeconds !== null && Number.isFinite(win.resetAfterSeconds)) {
    return Date.parse(usage.fetchedAt) + win.resetAfterSeconds * 1000;
  }
  return null;
}

export function resolveResetMs(account: CodexAccount, which: "primary" | "secondary"): number | null {
  return resolveUsageResetMs(account.cachedUsage, which);
}

function upcomingResetMs(usage: CodexUsageSnapshot | null, nowMs: number): number | null {
  const p = resolveUsageResetMs(usage, "primary");
  const s = resolveUsageResetMs(usage, "secondary");
  if (p !== null && p > nowMs - 60_000) return p;
  if (s !== null && s > nowMs - 60_000) return s;
  return p ?? s;
}

/**
 * Sorts accounts strictly by soonest reset or alphabetically.
 * The active account stays in its natural position so switching never shuffles rows under the user's cursor.
 */
export function orderAccounts<T extends SortableQuotaItem>(
  accounts: T[],
  mode: AccountSortMode,
  nowMs: number = Date.now()
): T[] {
  return [...accounts].sort((a, b) => {
    if (mode === "alphabetical") {
      const aKey = (a.email || a.label).trim();
      const bKey = (b.email || b.label).trim();
      const byEmail = aKey.localeCompare(bKey, undefined, { sensitivity: "base" });
      return byEmail !== 0 ? byEmail : a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    }

    const ar = upcomingResetMs(a.cachedUsage, nowMs);
    const br = upcomingResetMs(b.cachedUsage, nowMs);
    if (ar !== null && br !== null && ar !== br) return ar - br;
    if (ar !== null && br === null) return -1;
    if (ar === null && br !== null) return 1;
    return a.label.localeCompare(b.label);
  });
}

/** Calculates the single earliest reset wakeup (+10s buffer) so Orchestrator never polls idly. */
export function nextScheduledResetCheck(
  accounts: Array<{ id: string; label: string; isLinked: boolean; cachedUsage: CodexUsageSnapshot | null }>,
  policy: RefreshPolicy,
  nowMs: number = Date.now()
): ScheduledCheckInfo | null {
  if (policy === "manual") return null;

  const candidates: Array<{ id: string; label: string; checkMs: number }> = [];
  for (const account of accounts) {
    if (!account.isLinked || !account.cachedUsage) continue;
    const fetchedMs = Date.parse(account.cachedUsage.fetchedAt);
    const resets = [
      resolveUsageResetMs(account.cachedUsage, "primary"),
      resolveUsageResetMs(account.cachedUsage, "secondary")
    ].filter((ms): ms is number => ms !== null && fetchedMs < ms);

    if (resets.length === 0) continue;
    const earliest = Math.min(...resets);
    candidates.push({
      id: account.id,
      label: account.label,
      checkMs: Math.max(nowMs + 1000, earliest + RESET_BUFFER_MS)
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.checkMs - b.checkMs);
  const first = candidates[0];
  const grouped = candidates.filter((c) => c.checkMs - first.checkMs <= GROUP_WINDOW_MS);

  return {
    date: new Date(first.checkMs).toISOString(),
    accountIds: grouped.map((c) => c.id),
    labels: grouped.map((c) => c.label)
  };
}

/** On startup, only refreshes linked accounts with missing cache, an elapsed reset, or a stale active session. */
export function accountsNeedingStartupRefresh(
  accounts: Array<{ id: string; isLinked: boolean; cachedUsage: CodexUsageSnapshot | null }>,
  activeId: string | null,
  policy: RefreshPolicy,
  nowMs: number = Date.now()
): string[] {
  if (policy === "manual") return [];

  const result: string[] = [];
  for (const account of accounts) {
    if (!account.isLinked) continue;
    if (!account.cachedUsage) {
      result.push(account.id);
      continue;
    }

    const fetchedMs = Date.parse(account.cachedUsage.fetchedAt);
    const hasElapsedReset = [
      resolveUsageResetMs(account.cachedUsage, "primary"),
      resolveUsageResetMs(account.cachedUsage, "secondary")
    ].some((ms) => ms !== null && ms <= nowMs && fetchedMs < ms);

    if (hasElapsedReset) {
      result.push(account.id);
      continue;
    }

    if (account.id === activeId && nowMs - fetchedMs > ACTIVE_STALE_MS) {
      result.push(account.id);
    }
  }
  return result;
}

export type AccountWarmupDecision =
  | { status: "skip" }
  | { status: "active"; resetAtMs: number | null }
  | { status: "wait"; waitUntilMs: number; resetAtMs: number }
  | { status: "ready" };

export interface EvaluateWarmupOptions {
  cooldownMs: number;
  nowMs?: number;
  imminentWaitMs?: number;
  settleBufferMs?: number;
}

/**
 * Determines whether an account needs a warmup prompt right now, should wait briefly
 * for an imminent 5h window reset, or already has an active 5h window counting down.
 */
export function evaluateAccountWarmup(
  account: CodexAccount,
  options: EvaluateWarmupOptions
): AccountWarmupDecision {
  const {
    cooldownMs,
    nowMs = Date.now(),
    imminentWaitMs = 0,
    settleBufferMs = WARMUP_RESET_SETTLE_MS
  } = options;

  if (!account.warmupEnabled || !account.rawAuthJson) {
    return { status: "skip" };
  }

  const lastWarmupMs = account.lastWarmupAt ? Date.parse(account.lastWarmupAt) : NaN;
  const inCooldown = Number.isFinite(lastWarmupMs) && cooldownMs > 0 && nowMs - lastWarmupMs < cooldownMs;
  const usage = account.cachedUsage;
  const pw = usage?.primaryWindow ?? null;

  if (!usage || !pw) {
    return inCooldown ? { status: "active", resetAtMs: null } : { status: "ready" };
  }

  const resetMs = resolveUsageResetMs(usage, "primary");
  const windowSec = pw.limitWindowSeconds > 0 ? pw.limitWindowSeconds : 18_000;
  const windowMs = windowSec * 1000;

  // Cached 5h window has already expired -> ready to warm unless we already warmed after that reset.
  if (resetMs !== null && resetMs <= nowMs) {
    if (inCooldown && Number.isFinite(lastWarmupMs) && lastWarmupMs >= resetMs) {
      return { status: "active", resetAtMs: resetMs };
    }
    return { status: "ready" };
  }

  if (resetMs !== null && resetMs > nowMs) {
    const fetchedMs = Date.parse(usage.fetchedAt);
    const warmedThisWindow =
      Number.isFinite(lastWarmupMs) &&
      lastWarmupMs >= resetMs - windowMs - WARMUP_WINDOW_MATCH_TOLERANCE_MS &&
      lastWarmupMs <= resetMs;
    const clockTickingByResetAfter =
      pw.resetAfterSeconds !== null &&
      pw.resetAfterSeconds > 0 &&
      pw.resetAfterSeconds < windowSec - WARMUP_CLOCK_TICKING_MARGIN_SEC;
    const clockTickingByResetAt =
      pw.resetAfterSeconds === null &&
      Number.isFinite(fetchedMs) &&
      resetMs - fetchedMs < windowMs - WARMUP_CLOCK_TICKING_MARGIN_SEC * 1000;
    const windowIsActive = pw.usedPercent > 0 || warmedThisWindow || clockTickingByResetAfter || clockTickingByResetAt;

    if (!windowIsActive) {
      return inCooldown ? { status: "active", resetAtMs: resetMs } : { status: "ready" };
    }

    if (imminentWaitMs > 0 && resetMs - nowMs <= imminentWaitMs) {
      return {
        status: "wait",
        waitUntilMs: resetMs + settleBufferMs,
        resetAtMs: resetMs
      };
    }

    return { status: "active", resetAtMs: resetMs };
  }

  if (pw.usedPercent > 0 || inCooldown) {
    return { status: "active", resetAtMs: null };
  }
  return { status: "ready" };
}

export interface PlannedWarmupWait {
  account: CodexAccount;
  waitUntilMs: number;
  resetAtMs: number;
}

export interface ScheduledWarmupPlan {
  ready: CodexAccount[];
  wait: PlannedWarmupWait[];
}

/**
 * Splits enabled accounts into immediately ready accounts (shuffled with active first)
 * and accounts whose 5h window expires within `imminentWaitMs` (sorted earliest reset first).
 * Accounts already inside a healthy 5h window beyond `imminentWaitMs` are skipped.
 */
export function planScheduledWarmup(
  accounts: CodexAccount[],
  options: {
    cooldownMs: number;
    nowMs?: number;
    activeAccountId?: string | null;
    imminentWaitMs?: number;
    settleBufferMs?: number;
    filterIds?: string[] | null;
    rand?: () => number;
  }
): ScheduledWarmupPlan {
  const {
    cooldownMs,
    nowMs = Date.now(),
    activeAccountId = null,
    imminentWaitMs = WARMUP_IMMINENT_WAIT_MS,
    settleBufferMs = WARMUP_RESET_SETTLE_MS,
    filterIds = null,
    rand = Math.random
  } = options;
  const filterSet = filterIds ? new Set(filterIds) : null;

  const readyPool: CodexAccount[] = [];
  const wait: PlannedWarmupWait[] = [];

  for (const account of accounts) {
    if (filterSet && !filterSet.has(account.id)) continue;
    const decision = evaluateAccountWarmup(account, {
      cooldownMs,
      nowMs,
      imminentWaitMs,
      settleBufferMs
    });
    if (decision.status === "ready") {
      readyPool.push(account);
    } else if (decision.status === "wait") {
      wait.push({
        account,
        waitUntilMs: decision.waitUntilMs,
        resetAtMs: decision.resetAtMs
      });
    }
  }

  const ready = orderWithJitterShuffle(readyPool, (a) => a.id === activeAccountId, rand);
  wait.sort((a, b) => a.waitUntilMs - b.waitUntilMs);
  return { ready, wait };
}

/**
 * After a successful warmup + usage refresh, detects whether the prompt landed just
 * before the previous 5h window closed (e.g. clock skew). Returns the timestamp to wait
 * for before sending one follow-up warmup, or null if the new 5h window is confirmed.
 */
export function warmupFollowupWaitUntilMs(
  usage: CodexUsageSnapshot | null,
  nowMs: number = Date.now(),
  settleBufferMs: number = WARMUP_RESET_SETTLE_MS
): number | null {
  const resetMs = resolveUsageResetMs(usage, "primary");
  if (resetMs === null) return null;
  const remaining = resetMs - nowMs;
  if (remaining > 0 && remaining <= WARMUP_FOLLOWUP_WINDOW_MS) {
    return resetMs + settleBufferMs;
  }
  return null;
}

/** Returns linked accounts ready for post-reset warmup (enabled, idle/reset, not already active in a 5h window). */
export function selectAfterResetWarmupIds(
  accounts: CodexAccount[],
  options: {
    cooldownMs: number;
    filterIds?: string[] | null;
    nowMs?: number;
  }
): string[] {
  const { cooldownMs, filterIds = null, nowMs = Date.now() } = options;
  const filterSet = filterIds ? new Set(filterIds) : null;

  const result: string[] = [];
  for (const account of accounts) {
    if (filterSet && !filterSet.has(account.id)) continue;
    if (!account.cachedUsage?.primaryWindow) continue;
    const decision = evaluateAccountWarmup(account, {
      cooldownMs,
      nowMs,
      imminentWaitMs: 0
    });
    if (decision.status === "ready") {
      result.push(account.id);
    }
  }
  return result;
}
