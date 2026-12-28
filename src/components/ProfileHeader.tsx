import type { OrchestratorState } from "../../electron/core/types";
import { formatCountdown, remainingPct } from "../lib/format";
import { getStrings } from "../lib/i18n";

interface ProfileHeaderProps {
  state: OrchestratorState;
  nowMs: number;
}

export function ProfileHeader({ state, nowMs }: ProfileHeaderProps) {
  const t = getStrings(state.settings.language);
  const lang = state.settings.language;

  const initials = state.profileName
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "U";

  const activeCodex = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const activeCodexPct = activeCodex?.cachedUsage?.primaryWindow
    ? Math.round(remainingPct(activeCodex.cachedUsage.primaryWindow.usedPercent))
    : null;

  const activeClaude = state.claudeAccounts.find((a) => a.id === state.activeClaudeAccountId) ?? null;
  const activeClaudePct = activeClaude?.cachedUsage?.primaryWindow
    ? Math.round(remainingPct(activeClaude.cachedUsage.primaryWindow.usedPercent))
    : null;

  const agGemini5h = state.antigravity.status === "connected"
    ? state.antigravity.groups.find((g) => g.name === "Gemini")?.buckets.find((b) => b.window === "5h")?.remainingPercent ?? null
    : null;

  // Aggregate 5h session usage across every connected provider reading.
  const samples: number[] = [];
  for (const a of state.accounts) {
    if (a.cachedUsage?.primaryWindow) samples.push(a.cachedUsage.primaryWindow.usedPercent);
  }
  for (const a of state.claudeAccounts) {
    if (a.cachedUsage?.primaryWindow) samples.push(a.cachedUsage.primaryWindow.usedPercent);
  }
  if (state.antigravity.status === "connected") {
    for (const g of state.antigravity.groups) {
      for (const b of g.buckets) {
        if (b.window === "5h" && b.remainingPercent !== null) samples.push(100 - b.remainingPercent);
      }
    }
  }

  const avgUsed = samples.length > 0
    ? Math.round(samples.reduce((sum, v) => sum + v, 0) / samples.length)
    : null;
  const totalCount =
    state.accounts.length +
    state.claudeAccounts.length +
    (state.antigravity.status === "connected" ? 1 : 0);

  const nextReset = state.nextScheduledCheck
    ? formatCountdown(state.nextScheduledCheck.date, null, nowMs, lang)
    : null;

  return (
    <section className="profile-card">
      <div className="profile-card__left">
        <div className="profile-avatar" aria-hidden="true">{initials}</div>
        <div className="profile-card__info">
          <strong>{state.profileName}</strong>
          <div className="profile-card__meta tabular">
            <span>{totalCount} {t.profile.accounts}</span>
            {avgUsed !== null ? (
              <span>· {avgUsed}% {t.profile.avgUsed}</span>
            ) : (
              <span>· {t.profile.noData}</span>
            )}
            {nextReset && <span>· {t.profile.nextReset} {nextReset}</span>}
          </div>
        </div>
      </div>

      <div className="provider-pills">
        {state.accounts.length > 0 && (
          <span className="provider-pill tabular">
            <span className="dot dot--codex" />
            Codex
            <strong>{activeCodexPct !== null ? `${activeCodexPct}%` : "—"}</strong>
          </span>
        )}
        {state.claudeAccounts.length > 0 && (
          <span className="provider-pill tabular">
            <span className="dot dot--claude" />
            Claude
            <strong>{activeClaudePct !== null ? `${activeClaudePct}%` : "—"}</strong>
          </span>
        )}
        {state.antigravity.status === "connected" && (
          <span className="provider-pill tabular">
            <span className="dot dot--antigravity" />
            Antigravity
            <strong>{agGemini5h !== null ? `${Math.round(agGemini5h)}%` : "—"}</strong>
          </span>
        )}
      </div>
    </section>
  );
}
