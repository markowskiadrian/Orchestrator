import type { AntigravitySnapshot, AppSettings, ClaudeAccount, CodexAccount } from "./types";
import { remainingPercent } from "./ordering";

const FIVE_HOURS_MS = 5 * 3_600_000;

export interface BurnWindowsEstimate {
  weeklyRemainingPct: number;
  windowsNeeded: number;
  windowsAvailable: number | null;
  atRisk: boolean;
  label: string;
}

/**
 * Estimates how many full 5-hour windows are needed to consume the remaining weekly quota
 * and compares that against the number of full 5-hour cycles left before the weekly reset.
 */
export function computeWeeklyBurnWindows(params: {
  weeklyRemainingPct: number | null;
  weeklyResetAt: string | null;
  weeklyResetAfterSeconds?: number | null;
  weeklyPctPerFiveHour: number;
  nowMs?: number;
}): BurnWindowsEstimate | null {
  const { weeklyRemainingPct, weeklyResetAt, weeklyResetAfterSeconds, nowMs = Date.now() } = params;
  if (weeklyRemainingPct === null || !Number.isFinite(weeklyRemainingPct) || weeklyRemainingPct <= 0) {
    return null;
  }

  const pctPerWindow = Math.max(5, Math.min(100, params.weeklyPctPerFiveHour || 16));
  const rawNeeded = weeklyRemainingPct / pctPerWindow;
  const windowsNeeded = Math.round(rawNeeded * 10) / 10;

  let resetMs: number | null = null;
  if (weeklyResetAt) {
    const parsed = Date.parse(weeklyResetAt);
    if (Number.isFinite(parsed)) resetMs = parsed;
  } else if (typeof weeklyResetAfterSeconds === "number" && Number.isFinite(weeklyResetAfterSeconds)) {
    resetMs = nowMs + weeklyResetAfterSeconds * 1000;
  }

  let windowsAvailable: number | null = null;
  if (resetMs !== null) {
    const remainingMs = Math.max(0, resetMs - nowMs);
    windowsAvailable = Math.floor(remainingMs / FIVE_HOURS_MS);
  }

  const formatted = Number.isInteger(windowsNeeded) || Math.abs(windowsNeeded - Math.round(windowsNeeded)) < 0.05
    ? `${Math.round(windowsNeeded)}`
    : windowsNeeded.toFixed(1);

  return {
    weeklyRemainingPct: Math.round(weeklyRemainingPct),
    windowsNeeded,
    windowsAvailable,
    atRisk: windowsAvailable !== null && windowsNeeded > windowsAvailable,
    label: `~${formatted}×5h`
  };
}

export function getAntigravityPctPerFiveHour(
  groupName: string,
  settings: Pick<AppSettings, "antigravityGeminiPctPerFiveHour" | "antigravityClaudePctPerFiveHour">
): number {
  if (/claude|gpt/i.test(groupName)) {
    return settings.antigravityClaudePctPerFiveHour || 50;
  }
  return settings.antigravityGeminiPctPerFiveHour || 25;
}

export function computePoolBurnWindows(
  accounts: CodexAccount[],
  weeklyPctPerFiveHour: number,
  nowMs: number = Date.now()
): { totalNeeded: number; atRiskCount: number; accountCount: number } {
  let total = 0;
  let atRiskCount = 0;
  let accountCount = 0;

  for (const account of accounts) {
    if (!account.rawAuthJson || !account.cachedUsage?.secondaryWindow) continue;
    const weekly = account.cachedUsage.secondaryWindow;
    const estimate = computeWeeklyBurnWindows({
      weeklyRemainingPct: remainingPercent(weekly.usedPercent),
      weeklyResetAt: weekly.resetAt,
      weeklyResetAfterSeconds: weekly.resetAfterSeconds,
      weeklyPctPerFiveHour,
      nowMs
    });
    if (!estimate) continue;
    total += estimate.windowsNeeded;
    if (estimate.atRisk) atRiskCount += 1;
    accountCount += 1;
  }

  return {
    totalNeeded: Math.round(total * 10) / 10,
    atRiskCount,
    accountCount
  };
}

/**
 * Estimates total full 5-hour windows already consumed across linked Codex, Claude, and Antigravity weekly pools.
 */
export function computeTotalBurnedWindows(params: {
  accounts: CodexAccount[];
  claudeAccounts: ClaudeAccount[];
  antigravity: AntigravitySnapshot;
  settings: Pick<
    AppSettings,
    "weeklyPctPerFiveHour" | "antigravityGeminiPctPerFiveHour" | "antigravityClaudePctPerFiveHour"
  >;
}): { totalBurned: number; sampleCount: number; label: string } {
  const { accounts, claudeAccounts, antigravity, settings } = params;
  const codexPctPerWindow = Math.max(5, Math.min(100, settings.weeklyPctPerFiveHour || 16));
  let total = 0;
  let sampleCount = 0;

  for (const account of accounts) {
    if (!account.rawAuthJson || !account.cachedUsage?.secondaryWindow) continue;
    const used = Math.max(0, Math.min(100, account.cachedUsage.secondaryWindow.usedPercent));
    total += used / codexPctPerWindow;
    sampleCount += 1;
  }

  for (const account of claudeAccounts) {
    if (!account.rawCredentialsJson || !account.cachedUsage?.secondaryWindow) continue;
    const used = Math.max(0, Math.min(100, account.cachedUsage.secondaryWindow.usedPercent));
    total += used / codexPctPerWindow;
    sampleCount += 1;
  }

  if (antigravity.status === "connected") {
    for (const group of antigravity.groups) {
      const weekly = group.buckets.find((b) => b.window === "weekly");
      if (!weekly || weekly.remainingPercent === null || !Number.isFinite(weekly.remainingPercent)) continue;
      const pctPerWindow = Math.max(5, Math.min(100, getAntigravityPctPerFiveHour(group.name, settings)));
      const used = Math.max(0, Math.min(100, 100 - weekly.remainingPercent));
      total += used / pctPerWindow;
      sampleCount += 1;
    }
  }

  const totalBurned = Math.round(total * 10) / 10;
  const formatted = Number.isInteger(totalBurned) || Math.abs(totalBurned - Math.round(totalBurned)) < 0.05
    ? `${Math.round(totalBurned)}`
    : totalBurned.toFixed(1);

  return {
    totalBurned,
    sampleCount,
    label: `~${formatted}×5h`
  };
}
