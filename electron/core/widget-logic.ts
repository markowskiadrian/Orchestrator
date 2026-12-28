import { accountDisplayName } from "./account-display";
import { getAntigravityPctPerFiveHour } from "./burn-calc";
import { remainingPercent, resolveUsageResetMs } from "./ordering";
import type { OrchestratorState, WidgetProviderFilter } from "./types";

export interface CompactWidgetTarget {
  id: string;
  provider: "codex" | "claude" | "antigravity";
  providerName: "Codex" | "Claude" | "Antigravity";
  label: string;
  reason: "full" | "soonestReset" | "active";
  isActive: boolean;
  canSwitch: boolean;
  primaryRemainingPct: number | null;
  primaryResetAt: string | null;
  primaryResetAfterSeconds: number | null;
  weeklyRemainingPct: number | null;
  weeklyResetAt: string | null;
  weeklyResetAfterSeconds: number | null;
  weeklyWindowSeconds: number;
  weeklyPctPerFiveHour: number;
}

/**
 * Selects the single most actionable quota entry for the compact desktop widget:
 * prioritizes any linked entry with a full (≥99%) 5-hour window, then the item resetting soonest.
 */
export function selectCompactWidgetTarget(
  state: OrchestratorState,
  nowMs: number = Date.now(),
  providerFilter: WidgetProviderFilter = state.settings.widgetProviderFilter ?? "all"
): CompactWidgetTarget | null {
  const candidates: Array<{
    target: CompactWidgetTarget;
    soonestResetMs: number | null;
    isFull: boolean;
    weeklyScore: number;
  }> = [];

  if (providerFilter === "all" || providerFilter === "codex") {
    for (const account of state.accounts) {
      if (!account.rawAuthJson) continue;
      const primary = account.cachedUsage?.primaryWindow ?? null;
      const secondary = account.cachedUsage?.secondaryWindow ?? null;
      const p5 = primary ? remainingPercent(primary.usedPercent) : null;
      const p7 = secondary ? remainingPercent(secondary.usedPercent) : null;
      const r5 = resolveUsageResetMs(account.cachedUsage, "primary");
      const r7 = resolveUsageResetMs(account.cachedUsage, "secondary");
      const upcoming = [r5, r7].filter((ms): ms is number => ms !== null && ms > nowMs - 60_000);
      const soonest = upcoming.length > 0 ? Math.min(...upcoming) : null;

      candidates.push({
        target: {
          id: account.id,
          provider: "codex",
          providerName: "Codex",
          label: accountDisplayName(account, state.settings.maskEmails),
          reason: "active",
          isActive: account.id === state.activeAccountId,
          canSwitch: account.id !== state.activeAccountId,
          primaryRemainingPct: p5,
          primaryResetAt: primary?.resetAt ?? null,
          primaryResetAfterSeconds: primary?.resetAfterSeconds ?? null,
          weeklyRemainingPct: p7,
          weeklyResetAt: secondary?.resetAt ?? null,
          weeklyResetAfterSeconds: secondary?.resetAfterSeconds ?? null,
          weeklyWindowSeconds: secondary?.limitWindowSeconds || 604_800,
          weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour
        },
        soonestResetMs: soonest,
        isFull: p5 !== null && p5 >= 99 && (p7 === null || p7 > 0),
        weeklyScore: p7 ?? 0
      });
    }
  }

  if (providerFilter === "all" || providerFilter === "claude") {
    for (const account of state.claudeAccounts) {
      if (!account.rawCredentialsJson) continue;
      const primary = account.cachedUsage?.primaryWindow ?? null;
      const secondary = account.cachedUsage?.secondaryWindow ?? null;
      const p5 = primary ? remainingPercent(primary.usedPercent) : null;
      const p7 = secondary ? remainingPercent(secondary.usedPercent) : null;
      const r5 = resolveUsageResetMs(account.cachedUsage, "primary");
      const r7 = resolveUsageResetMs(account.cachedUsage, "secondary");
      const upcoming = [r5, r7].filter((ms): ms is number => ms !== null && ms > nowMs - 60_000);
      const soonest = upcoming.length > 0 ? Math.min(...upcoming) : null;

      candidates.push({
        target: {
          id: account.id,
          provider: "claude",
          providerName: "Claude",
          label: accountDisplayName(account, state.settings.maskEmails),
          reason: "active",
          isActive: account.id === state.activeClaudeAccountId,
          canSwitch: account.id !== state.activeClaudeAccountId,
          primaryRemainingPct: p5,
          primaryResetAt: primary?.resetAt ?? null,
          primaryResetAfterSeconds: primary?.resetAfterSeconds ?? null,
          weeklyRemainingPct: p7,
          weeklyResetAt: secondary?.resetAt ?? null,
          weeklyResetAfterSeconds: secondary?.resetAfterSeconds ?? null,
          weeklyWindowSeconds: secondary?.limitWindowSeconds || 604_800,
          weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour
        },
        soonestResetMs: soonest,
        isFull: p5 !== null && p5 >= 99 && (p7 === null || p7 > 0),
        weeklyScore: p7 ?? 0
      });
    }
  }

  if ((providerFilter === "all" || providerFilter === "antigravity") && state.antigravity.status === "connected") {
    for (const group of state.antigravity.groups) {
      const fiveHour = group.buckets.find((b) => b.window === "5h") ?? null;
      const weekly = group.buckets.find((b) => b.window === "weekly") ?? null;
      const p5 = fiveHour?.remainingPercent ?? null;
      const p7 = weekly?.remainingPercent ?? null;
      const r5 = fiveHour?.resetAt ? Date.parse(fiveHour.resetAt) : null;
      const r7 = weekly?.resetAt ? Date.parse(weekly.resetAt) : null;
      const upcoming = [r5, r7].filter((ms): ms is number => ms !== null && Number.isFinite(ms) && ms > nowMs - 60_000);
      const soonest = upcoming.length > 0 ? Math.min(...upcoming) : null;

      candidates.push({
        target: {
          id: `ag:${group.name}`,
          provider: "antigravity",
          providerName: "Antigravity",
          label: group.name,
          reason: "active",
          isActive: false,
          canSwitch: false,
          primaryRemainingPct: p5,
          primaryResetAt: fiveHour?.resetAt ?? null,
          primaryResetAfterSeconds: null,
          weeklyRemainingPct: p7,
          weeklyResetAt: weekly?.resetAt ?? null,
          weeklyResetAfterSeconds: null,
          weeklyWindowSeconds: 604_800,
          weeklyPctPerFiveHour: getAntigravityPctPerFiveHour(group.name, state.settings)
        },
        soonestResetMs: soonest,
        isFull: p5 !== null && p5 >= 99 && (p7 === null || p7 > 0),
        weeklyScore: p7 ?? 0
      });
    }
  }

  if (candidates.length === 0) return null;

  // Priority 1: full 5h window ready to burn (prefer highest weekly remaining, then active).
  const fullOnes = candidates
    .filter((c) => c.isFull)
    .sort((a, b) => {
      if (b.weeklyScore !== a.weeklyScore) return b.weeklyScore - a.weeklyScore;
      return Number(b.target.isActive) - Number(a.target.isActive);
    });
  if (fullOnes.length > 0) {
    return { ...fullOnes[0].target, reason: "full" };
  }

  // Priority 2: soonest upcoming reset across matching providers.
  const withResets = candidates
    .filter((c) => c.soonestResetMs !== null)
    .sort((a, b) => a.soonestResetMs! - b.soonestResetMs!);
  if (withResets.length > 0) {
    return { ...withResets[0].target, reason: "soonestReset" };
  }

  const active = candidates.find((c) => c.target.isActive);
  return { ...(active ?? candidates[0]).target, reason: "active" };
}
