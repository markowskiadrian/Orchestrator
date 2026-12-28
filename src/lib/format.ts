import type { CodexAccount } from "../../electron/core/types";

export function remainingPct(usedPercent: number): number {
  return Math.max(0, Math.min(100, 100 - usedPercent));
}

export function formatCountdown(isoDate: string | null, fallbackSeconds: number | null, nowMs: number): string | null {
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
  if (remainingSeconds <= 0) return "teraz";

  const totalMinutes = Math.max(1, Math.ceil(remainingSeconds / 60));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    const unit = days === 1 ? "dzień" : "dni";
    return hours > 0 ? `${days} ${unit} ${hours} godz.` : `${days} ${unit}`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} godz. ${minutes} min` : `${hours} godz.`;
  }
  return `${minutes} min`;
}

export function formatPlan(planType: string): string {
  switch (planType.toLowerCase()) {
    case "plus": return "Plus";
    case "pro": return "Pro";
    case "prolite": return "Pro Lite";
    case "team": return "Team";
    case "enterprise": return "Enterprise";
    case "free": return "Free";
    case "": return "Slot";
    default: return planType.charAt(0).toUpperCase() + planType.slice(1);
  }
}

export function formatEmail(email: string, mask: boolean): string {
  if (!email) return "Niepodpięte konto";
  if (!mask) return email;
  const at = email.indexOf("@");
  if (at === -1) return "••••";
  return `${email.slice(0, 2)}•••${email.slice(at)}`;
}

export function formatTimeShort(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
}

export function isExhausted(account: CodexAccount): boolean {
  const usage = account.cachedUsage;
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
