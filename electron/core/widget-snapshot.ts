import os from "node:os";
import path from "node:path";
import { accountDisplayName } from "./account-display";
import { computeWeeklyBurnWindows, getAntigravityPctPerFiveHour } from "./burn-calc";
import { remainingPercent } from "./ordering";
import type {
  AppLanguage,
  AppTheme,
  ForecastLikelihoodTier,
  OrchestratorState,
  WidgetProviderFilter
} from "./types";
import { getDefaultVaultPath, writeFileSecureAtomic } from "./vault";
import { selectCompactWidgetTarget } from "./widget-logic";

export const NATIVE_WIDGET_BUNDLE_ID = "app.orchestrator.widgets.extension";

export interface WidgetSnapshotItem {
  id: string;
  provider: "codex" | "claude" | "antigravity";
  providerName: "Codex" | "Claude" | "Antigravity";
  title: string;
  isActive: boolean;
  primaryPct: number | null;
  primaryResetAt: string | null;
  weeklyPct: number | null;
  weeklyResetAt: string | null;
  burnLabel: string | null;
  burnAtRisk: boolean;
}

export interface WidgetSnapshotCompactTarget extends WidgetSnapshotItem {
  reason: "full" | "soonestReset" | "active";
}

export interface WidgetSnapshotForecast {
  status: "idle" | "ok" | "error";
  prob24h: number | null;
  prob48h: number | null;
  likelihoodTier: ForecastLikelihoodTier;
  estimatedNextStartAt: string | null;
  isEstimatedOverdue: boolean;
}

/** Non-secret display snapshot consumed by the sandboxed native macOS WidgetKit extension. */
export interface WidgetSnapshotPayload {
  generatedAt: string;
  language: AppLanguage;
  theme: AppTheme;
  providerFilter: WidgetProviderFilter;
  compactTarget: WidgetSnapshotCompactTarget | null;
  items: WidgetSnapshotItem[];
  forecast: WidgetSnapshotForecast;
}

function roundPct(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function resolveIsoReset(resetAt: string | null, resetAfterSeconds: number | null, nowMs: number): string | null {
  if (resetAt && Number.isFinite(Date.parse(resetAt))) {
    return new Date(Date.parse(resetAt)).toISOString();
  }
  if (typeof resetAfterSeconds === "number" && Number.isFinite(resetAfterSeconds)) {
    return new Date(nowMs + resetAfterSeconds * 1000).toISOString();
  }
  return null;
}

export function buildWidgetSnapshot(
  state: OrchestratorState,
  nowMs: number = Date.now()
): WidgetSnapshotPayload {
  const items: WidgetSnapshotItem[] = [];

  for (const account of state.accounts) {
    if (!account.rawAuthJson) continue;
    const primary = account.cachedUsage?.primaryWindow ?? null;
    const secondary = account.cachedUsage?.secondaryWindow ?? null;
    const p5 = primary ? remainingPercent(primary.usedPercent) : null;
    const p7 = secondary ? remainingPercent(secondary.usedPercent) : null;
    const burn = computeWeeklyBurnWindows({
      weeklyRemainingPct: p7,
      weeklyResetAt: secondary?.resetAt ?? null,
      weeklyResetAfterSeconds: secondary?.resetAfterSeconds ?? null,
      weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour,
      nowMs
    });

    items.push({
      id: account.id,
      provider: "codex",
      providerName: "Codex",
      title: accountDisplayName(account, state.settings.maskEmails),
      isActive: account.id === state.activeAccountId,
      primaryPct: roundPct(p5),
      primaryResetAt: resolveIsoReset(primary?.resetAt ?? null, primary?.resetAfterSeconds ?? null, nowMs),
      weeklyPct: roundPct(p7),
      weeklyResetAt: resolveIsoReset(secondary?.resetAt ?? null, secondary?.resetAfterSeconds ?? null, nowMs),
      burnLabel: burn?.label ?? null,
      burnAtRisk: burn?.atRisk ?? false
    });
  }

  for (const account of state.claudeAccounts) {
    if (!account.rawCredentialsJson) continue;
    const primary = account.cachedUsage?.primaryWindow ?? null;
    const secondary = account.cachedUsage?.secondaryWindow ?? null;
    const p5 = primary ? remainingPercent(primary.usedPercent) : null;
    const p7 = secondary ? remainingPercent(secondary.usedPercent) : null;
    const burn = computeWeeklyBurnWindows({
      weeklyRemainingPct: p7,
      weeklyResetAt: secondary?.resetAt ?? null,
      weeklyResetAfterSeconds: secondary?.resetAfterSeconds ?? null,
      weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour,
      nowMs
    });

    items.push({
      id: account.id,
      provider: "claude",
      providerName: "Claude",
      title: accountDisplayName(account, state.settings.maskEmails),
      isActive: account.id === state.activeClaudeAccountId,
      primaryPct: roundPct(p5),
      primaryResetAt: resolveIsoReset(primary?.resetAt ?? null, primary?.resetAfterSeconds ?? null, nowMs),
      weeklyPct: roundPct(p7),
      weeklyResetAt: resolveIsoReset(secondary?.resetAt ?? null, secondary?.resetAfterSeconds ?? null, nowMs),
      burnLabel: burn?.label ?? null,
      burnAtRisk: burn?.atRisk ?? false
    });
  }

  if (state.antigravity.status === "connected") {
    for (const group of state.antigravity.groups) {
      const fiveHour = group.buckets.find((b) => b.window === "5h") ?? null;
      const weekly = group.buckets.find((b) => b.window === "weekly") ?? null;
      const p5 = fiveHour?.remainingPercent ?? null;
      const p7 = weekly?.remainingPercent ?? null;
      const burn = computeWeeklyBurnWindows({
        weeklyRemainingPct: p7,
        weeklyResetAt: weekly?.resetAt ?? null,
        weeklyPctPerFiveHour: getAntigravityPctPerFiveHour(group.name, state.settings),
        nowMs
      });

      items.push({
        id: `ag:${group.name}`,
        provider: "antigravity",
        providerName: "Antigravity",
        title: group.name,
        isActive: false,
        primaryPct: roundPct(p5),
        primaryResetAt: resolveIsoReset(fiveHour?.resetAt ?? null, null, nowMs),
        weeklyPct: roundPct(p7),
        weeklyResetAt: resolveIsoReset(weekly?.resetAt ?? null, null, nowMs),
        burnLabel: burn?.label ?? null,
        burnAtRisk: burn?.atRisk ?? false
      });
    }
  }

  const compact = selectCompactWidgetTarget(state, nowMs, state.settings.widgetProviderFilter);
  const compactTarget: WidgetSnapshotCompactTarget | null = compact
    ? (() => {
        const burn = computeWeeklyBurnWindows({
          weeklyRemainingPct: compact.weeklyRemainingPct,
          weeklyResetAt: compact.weeklyResetAt,
          weeklyResetAfterSeconds: compact.weeklyResetAfterSeconds,
          weeklyPctPerFiveHour: compact.weeklyPctPerFiveHour,
          nowMs
        });
        return {
          id: compact.id,
          provider: compact.provider,
          providerName: compact.providerName,
          title: compact.label,
          reason: compact.reason,
          isActive: compact.isActive,
          primaryPct: roundPct(compact.primaryRemainingPct),
          primaryResetAt: resolveIsoReset(compact.primaryResetAt, compact.primaryResetAfterSeconds, nowMs),
          weeklyPct: roundPct(compact.weeklyRemainingPct),
          weeklyResetAt: resolveIsoReset(compact.weeklyResetAt, compact.weeklyResetAfterSeconds, nowMs),
          burnLabel: burn?.label ?? null,
          burnAtRisk: burn?.atRisk ?? false
        };
      })()
    : null;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    language: state.settings.language,
    theme: state.settings.theme,
    providerFilter: state.settings.widgetProviderFilter,
    compactTarget,
    items,
    forecast: {
      status: state.resetForecast.status,
      prob24h: state.burnReminder.effectiveProb24h,
      prob48h: state.burnReminder.effectiveProb48h,
      likelihoodTier: state.burnReminder.likelihoodTier,
      estimatedNextStartAt: state.resetForecast.estimatedNextStartAt,
      isEstimatedOverdue: state.resetForecast.isEstimatedOverdue
    }
  };
}

export function getWidgetSnapshotPaths(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "darwin") {
    const home = os.homedir();
    return [
      path.join(
        home,
        "Library",
        "Containers",
        NATIVE_WIDGET_BUNDLE_ID,
        "Data",
        "Library",
        "Application Support",
        "Orchestrator",
        "widget-snapshot.json"
      ),
      path.join(home, "Library", "Application Support", "Orchestrator", "widget-snapshot.json")
    ];
  }
  return [path.join(path.dirname(getDefaultVaultPath(platform)), "widget-snapshot.json")];
}

export function writeWidgetSnapshot(
  state: OrchestratorState,
  paths: string[] = getWidgetSnapshotPaths()
): string {
  const payload = buildWidgetSnapshot(state);
  const serialized = JSON.stringify(payload, null, 2);
  for (const dest of paths) {
    try {
      writeFileSecureAtomic(dest, serialized);
    } catch {
      // Never block main app updates if the widget container is unavailable or not yet initialized.
    }
  }
  return serialized;
}
