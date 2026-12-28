import type { AccountSortMode, CodexAccount, RefreshPolicy, ScheduledCheckInfo } from "./types";

const RESET_BUFFER_MS = 10_000;
const GROUP_WINDOW_MS = 15_000;
const ACTIVE_STALE_MS = 5 * 60_000;

export function remainingPercent(usedPercent: number): number {
  return Math.max(0, Math.min(100, 100 - usedPercent));
}

export function isAccountExhausted(account: CodexAccount): boolean {
  const usage = account.cachedUsage;
  if (!usage) return false;
  if (usage.limitReached) return true;
  if (usage.primaryWindow && remainingPercent(usage.primaryWindow.usedPercent) <= 0) {
    return true;
  }
  return false;
}

/** 0 = ready with headroom, 1 = linked without usage, 2 = unlinked slot awaiting OAuth, 3 = exhausted. */
export function readinessTier(account: CodexAccount): number {
  if (!account.rawAuthJson) return 2;
  if (!account.cachedUsage) return 1;
  if (isAccountExhausted(account)) return 3;
  if (account.cachedUsage.primaryWindow && remainingPercent(account.cachedUsage.primaryWindow.usedPercent) > 0) {
    return 0;
  }
  return 1;
}

export function resolveResetMs(account: CodexAccount, which: "primary" | "secondary"): number | null {
  const usage = account.cachedUsage;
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

function soonestResetMs(account: CodexAccount): number | null {
  const p = resolveResetMs(account, "primary");
  const s = resolveResetMs(account, "secondary");
  if (p !== null && s !== null) return Math.min(p, s);
  return p ?? s;
}

export function orderAccounts(
  accounts: CodexAccount[],
  activeId: string | null,
  mode: AccountSortMode,
  nowMs: number = Date.now()
): CodexAccount[] {
  const active = accounts.find((a) => a.id === activeId) ?? null;
  const inactive = accounts.filter((a) => a.id !== activeId);

  const sorted = [...inactive].sort((a, b) => {
    if (mode === "soonestReset") {
      const ar = upcomingResetMs(a, nowMs) ?? Number.MAX_SAFE_INTEGER;
      const br = upcomingResetMs(b, nowMs) ?? Number.MAX_SAFE_INTEGER;
      if (ar !== br) return ar - br;
      return a.label.localeCompare(b.label, "pl");
    }

    const ta = readinessTier(a);
    const tb = readinessTier(b);
    if (ta !== tb) return ta - tb;

    if (ta === 0) {
      const ap = a.cachedUsage?.primaryWindow ? remainingPercent(a.cachedUsage.primaryWindow.usedPercent) : 0;
      const bp = b.cachedUsage?.primaryWindow ? remainingPercent(b.cachedUsage.primaryWindow.usedPercent) : 0;
      if (ap !== bp) return bp - ap;

      const as = a.cachedUsage?.secondaryWindow ? remainingPercent(a.cachedUsage.secondaryWindow.usedPercent) : 100;
      const bs = b.cachedUsage?.secondaryWindow ? remainingPercent(b.cachedUsage.secondaryWindow.usedPercent) : 100;
      if (as !== bs) return bs - as;

      const ar = soonestResetMs(a) ?? Number.MAX_SAFE_INTEGER;
      const br = soonestResetMs(b) ?? Number.MAX_SAFE_INTEGER;
      if (ar !== br) return ar - br;
    }

    if (ta === 3) {
      const ar = soonestResetMs(a) ?? Number.MAX_SAFE_INTEGER;
      const br = soonestResetMs(b) ?? Number.MAX_SAFE_INTEGER;
      if (ar !== br) return ar - br;
    }

    return a.label.localeCompare(b.label, "pl");
  });

  return active ? [active, ...sorted] : sorted;
}

function upcomingResetMs(account: CodexAccount, nowMs: number): number | null {
  const p = resolveResetMs(account, "primary");
  const s = resolveResetMs(account, "secondary");
  if (p !== null && p > nowMs - 60_000) return p;
  if (s !== null && s > nowMs - 60_000) return s;
  return p ?? s;
}

export function recommendedNextAccountId(ordered: CodexAccount[], activeId: string | null): string | null {
  return ordered.find((a) => a.id !== activeId && readinessTier(a) === 0)?.id ?? null;
}

/** Calculates the single earliest reset wakeup (+10s buffer) so Orchestrator never polls idly. */
export function nextScheduledResetCheck(
  accounts: CodexAccount[],
  policy: RefreshPolicy,
  nowMs: number = Date.now()
): ScheduledCheckInfo | null {
  if (policy === "manual") return null;

  const candidates: Array<{ id: string; label: string; checkMs: number }> = [];
  for (const account of accounts) {
    if (!account.rawAuthJson || !account.cachedUsage) continue;
    const fetchedMs = Date.parse(account.cachedUsage.fetchedAt);
    const resets = [resolveResetMs(account, "primary"), resolveResetMs(account, "secondary")]
      .filter((ms): ms is number => ms !== null && ms > nowMs - 60_000 && fetchedMs < ms);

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
  accounts: CodexAccount[],
  activeId: string | null,
  policy: RefreshPolicy,
  nowMs: number = Date.now()
): string[] {
  if (policy === "manual") return [];

  const result: string[] = [];
  for (const account of accounts) {
    if (!account.rawAuthJson) continue;
    if (!account.cachedUsage) {
      result.push(account.id);
      continue;
    }

    const fetchedMs = Date.parse(account.cachedUsage.fetchedAt);
    const hasElapsedReset = [resolveResetMs(account, "primary"), resolveResetMs(account, "secondary")]
      .some((ms) => ms !== null && ms <= nowMs && fetchedMs < ms);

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
