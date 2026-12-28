import type { AppLanguage, CodexUsageSnapshot } from "../../electron/core/types";

export function remainingPct(usedPercent: number): number {
  return Math.max(0, Math.min(100, 100 - usedPercent));
}

export function formatCountdown(
  isoDate: string | null,
  fallbackSeconds: number | null,
  nowMs: number,
  lang: AppLanguage = "en"
): string | null {
  let remainingSeconds: number | null = null;
  if (isoDate) {
    const targetMs = Date.parse(isoDate);
    if (Number.isFinite(targetMs)) {
      remainingSeconds = Math.floor((targetMs - nowMs) / 1000);
    }
  } else if (fallbackSeconds !== null) {
    remainingSeconds = Math.floor(fallbackSeconds);
  }

  if (remainingSeconds === null) return null;
  if (remainingSeconds <= 0) return lang === "pl" ? "teraz" : "now";

  const totalMinutes = Math.max(1, Math.ceil(remainingSeconds / 60));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (lang === "pl") {
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    return `${minutes}m`;
  }

  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

export function formatPlan(planType: string): string {
  switch (planType.toLowerCase()) {
    case "plus": return "Plus";
    case "pro": return "Pro";
    case "prolite": return "Pro Lite";
    case "team": return "Team";
    case "enterprise": return "Enterprise";
    case "max": return "Max";
    case "free": return "Free";
    case "": return "";
    default: return planType.charAt(0).toUpperCase() + planType.slice(1);
  }
}

export function formatEmail(email: string, mask: boolean, emptyLabel: string): string {
  if (!email) return emptyLabel;
  if (!mask) return email;
  const at = email.indexOf("@");
  if (at === -1) return "••••";
  return `${email.slice(0, 2)}•••${email.slice(at)}`;
}

export function formatTimeShort(iso: string | null, lang: AppLanguage = "en"): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString(lang === "pl" ? "pl-PL" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

export function isExhausted(usage: CodexUsageSnapshot | null): boolean {
  if (!usage) return false;
  if (usage.limitReached) return true;
  if (usage.primaryWindow && remainingPct(usage.primaryWindow.usedPercent) <= 0) return true;
  return false;
}

export function quotaBarColor(percent: number | null, base: string): string {
  if (percent === null) return "transparent";
  if (percent <= 10) return "var(--danger)";
  if (percent <= 25) return "var(--warning)";
  return base;
}

export interface WeeklyPacing {
  expectedRemainingPct: number;
  deltaPct: number;
  usedPct: number;
  elapsedPct: number;
}

/**
 * Compares consumed weekly quota against linear elapsed time in the 7-day window.
 * Positive delta means burning faster than pace; negative means headroom ahead of pace.
 */
export function computeWeeklyPacing(
  remainingPercent: number | null,
  resetAt: string | null,
  resetAfterSeconds: number | null,
  limitWindowSeconds: number,
  nowMs: number
): WeeklyPacing | null {
  if (remainingPercent === null) return null;

  const windowMs = (limitWindowSeconds > 0 ? limitWindowSeconds : 604_800) * 1000;
  let resetMs: number | null = null;
  if (resetAt) {
    const parsed = Date.parse(resetAt);
    if (Number.isFinite(parsed)) resetMs = parsed;
  } else if (resetAfterSeconds !== null && Number.isFinite(resetAfterSeconds)) {
    resetMs = nowMs + resetAfterSeconds * 1000;
  }
  if (resetMs === null) return null;

  const timeRemainingPct = Math.max(0, Math.min(100, ((resetMs - nowMs) / windowMs) * 100));
  const elapsedPct = 100 - timeRemainingPct;
  const usedPct = Math.max(0, Math.min(100, 100 - remainingPercent));

  if (elapsedPct < 1 && usedPct === 0) return null;

  return {
    expectedRemainingPct: timeRemainingPct,
    deltaPct: Math.round(usedPct - elapsedPct),
    usedPct: Math.round(usedPct),
    elapsedPct: Math.round(elapsedPct)
  };
}
