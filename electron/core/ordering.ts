import type { AccountSortMode, CodexAccount, CodexUsageSnapshot, RefreshPolicy, ScheduledCheckInfo } from "./types";

const RESET_BUFFER_MS = 10_000;
const GROUP_WINDOW_MS = 15_000;
const ACTIVE_STALE_MS = 5 * 60_000;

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
    ].filter((ms): ms is number => ms !== null && ms > nowMs - 60_000 && fetchedMs < ms);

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

/** Returns linked accounts ready for post-reset warmup (enabled, cooldown elapsed, 5h window at 0% used). */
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
    if (!account.warmupEnabled || !account.rawAuthJson) continue;
    if (account.lastWarmupAt && nowMs - Date.parse(account.lastWarmupAt) < cooldownMs) continue;
    if (account.cachedUsage?.primaryWindow?.usedPercent === 0) {
      result.push(account.id);
    }
  }
  return result;
}
