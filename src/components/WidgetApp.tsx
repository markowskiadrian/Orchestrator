import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  CalendarRange,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  RefreshCw,
  Timer,
  X,
  Zap
} from "lucide-react";
import { accountDisplayName } from "../../electron/core/account-display";
import { computeWeeklyBurnWindows, getAntigravityPctPerFiveHour } from "../../electron/core/burn-calc";
import { remainingPercent } from "../../electron/core/ordering";
import { selectCompactWidgetTarget } from "../../electron/core/widget-logic";
import type { OrchestratorState, WidgetProviderFilter } from "../../electron/core/types";
import { formatCountdown, quotaBarColor } from "../lib/format";
import { getStrings } from "../lib/i18n";

const PROVIDER_NAME: Record<"codex" | "claude" | "antigravity", string> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity"
};

function ProviderBadge({ provider }: { provider: "codex" | "claude" | "antigravity" }) {
  return (
    <span className={`widget-provider-badge widget-provider-badge--${provider}`}>
      <span>{PROVIDER_NAME[provider]}</span>
    </span>
  );
}

export function WidgetApp() {
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    void window.orchestrator.getState().then(setState);
    return window.orchestrator.onStateChange(setState);
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    document.documentElement.dataset.platform = state.diagnostics.platform;
    document.documentElement.dataset.widget = "true";
    const pref = state.settings.theme;
    const resolved =
      pref === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
        : pref;
    document.documentElement.dataset.theme = resolved;
  }, [state?.settings.theme, state?.diagnostics.platform]);

  if (!state) return null;

  const lang = state.settings.language;
  const t = getStrings(lang);
  const mode = state.settings.widgetMode;
  const filter = state.settings.widgetProviderFilter ?? "all";
  const compactTarget = selectCompactWidgetTarget(state, nowMs, filter);

  const toggleMode = () => {
    void window.orchestrator.setWidgetMode(mode === "compact" ? "advanced" : "compact");
  };

  const toggleAlwaysOnTop = () => {
    void window.orchestrator.updateSettings({ widgetAlwaysOnTop: !state.settings.widgetAlwaysOnTop });
  };

  const isPinned = state.settings.widgetAlwaysOnTop;

  const setFilter = (next: WidgetProviderFilter) => {
    void window.orchestrator.updateSettings({ widgetProviderFilter: next });
  };

  const filterOptions: Array<{ id: WidgetProviderFilter; label: string }> = [
    { id: "all", label: t.widget.allProviders },
    { id: "codex", label: "CX" },
    { id: "claude", label: "CC" },
    { id: "antigravity", label: "AGY" }
  ];

  const showCodex = filter === "all" || filter === "codex";
  const showClaude = filter === "all" || filter === "claude";
  const showAntigravity = filter === "all" || filter === "antigravity";

  const tier = state.burnReminder.likelihoodTier;

  if (mode === "minimal") {
    const p5 = compactTarget?.primaryRemainingPct ?? null;
    const p7 = compactTarget?.weeklyRemainingPct ?? null;
    const providerColor =
      compactTarget?.provider === "claude"
        ? "var(--claude)"
        : compactTarget?.provider === "antigravity"
          ? "var(--antigravity)"
          : "var(--accent)";
    const reset5 = compactTarget
      ? formatCountdown(compactTarget.primaryResetAt, compactTarget.primaryResetAfterSeconds, nowMs, lang)
      : null;
    const reset7 = compactTarget
      ? formatCountdown(compactTarget.weeklyResetAt, compactTarget.weeklyResetAfterSeconds, nowMs, lang)
      : null;
    const pillTooltip = compactTarget
      ? `${compactTarget.providerName} · ${compactTarget.label}${reset5 ? ` · 5h ${reset5}` : ""}${reset7 ? ` · 7d ${reset7}` : ""}`
      : t.widget.empty;

    return (
      <div className="widget-shell widget-shell--minimal" title={pillTooltip}>
        <div className="widget-minimal">
          <span
            className="widget-minimal__dot"
            style={{ background: compactTarget ? quotaBarColor(p5 ?? p7 ?? 100, providerColor) : "var(--ink-muted)" }}
          />
          {compactTarget ? (
            <div className="widget-minimal__stats tabular">
              <div className="widget-minimal__metric">
                <span className="widget-minimal__bar">
                  <span
                    className="widget-minimal__bar-fill"
                    style={{
                      width: `${p5 !== null ? Math.max(0, Math.min(100, p5)) : 0}%`,
                      background: quotaBarColor(p5 ?? 0, providerColor)
                    }}
                  />
                </span>
                <strong>{p5 !== null ? `${Math.round(p5)}%` : "-"}</strong>
              </div>
              <span className="widget-minimal__sep" aria-hidden="true" />
              <span className="widget-minimal__week">
                <span>7d</span>
                <strong>{p7 !== null ? `${Math.round(p7)}%` : "-"}</strong>
              </span>
            </div>
          ) : (
            <span className="widget-minimal__empty">Orchestrator · -</span>
          )}

          <div className="widget-minimal__actions">
            <button
              type="button"
              className={`widget-btn widget-btn--minimal${isPinned ? " is-pinned" : ""}`}
              onClick={toggleAlwaysOnTop}
              title={isPinned ? t.widget.unpin : t.widget.pin}
              aria-label={isPinned ? t.widget.unpin : t.widget.pin}
              aria-pressed={isPinned}
            >
              {isPinned ? <Pin size={10} /> : <PinOff size={10} />}
            </button>
            <button
              type="button"
              className="widget-btn widget-btn--minimal"
              onClick={() => void window.orchestrator.setWidgetMode("compact")}
              title={t.widget.compact}
              aria-label={t.widget.compact}
            >
              <Maximize2 size={10} />
            </button>
            <button
              type="button"
              className="widget-btn widget-btn--minimal"
              onClick={() => void window.orchestrator.toggleWidget(false)}
              title="Close"
              aria-label="Close"
            >
              <X size={10} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="widget-shell">
      <header className="widget-bar">
        <div className="widget-bar__left">
          <img src="./icon.png" alt="" className="widget-icon" />
          <span className="widget-title">Orchestrator</span>
          {mode === "compact" && compactTarget && (
            <span className={`pill${compactTarget.reason === "full" ? " pill--accent" : ""}`}>
              {compactTarget.reason === "full" ? (
                <Zap size={10} strokeWidth={2.2} />
              ) : compactTarget.reason === "soonestReset" ? (
                <Timer size={10} strokeWidth={2.1} />
              ) : (
                <CheckCircle2 size={10} strokeWidth={2.1} />
              )}
              <span>
                {compactTarget.reason === "full"
                  ? t.widget.fullReady
                  : compactTarget.reason === "soonestReset"
                    ? t.widget.nextReset
                    : t.widget.active}
              </span>
            </span>
          )}
        </div>

        <div className="widget-bar__actions">
          <button
            type="button"
            className={`widget-btn${isPinned ? " is-pinned" : ""}`}
            onClick={toggleAlwaysOnTop}
            title={isPinned ? t.widget.unpin : t.widget.pin}
            aria-label={isPinned ? t.widget.unpin : t.widget.pin}
            aria-pressed={isPinned}
          >
            {isPinned ? <Pin size={11} /> : <PinOff size={11} />}
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.setWidgetMode("minimal")}
            title={t.widget.minimal}
            aria-label={t.widget.minimal}
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={toggleMode}
            title={mode === "compact" ? t.widget.advanced : t.widget.compact}
            aria-label={mode === "compact" ? t.widget.advanced : t.widget.compact}
          >
            {mode === "compact" ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.refreshAll()}
            title={t.row.refresh}
            aria-label={t.row.refresh}
          >
            <RefreshCw size={12} className={state.isRefreshing ? "spin" : ""} />
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.focusMainWindow("overview")}
            title={t.widget.openMain}
            aria-label={t.widget.openMain}
          >
            <ExternalLink size={12} />
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.toggleWidget(false)}
            title="Close"
            aria-label="Close"
          >
            <X size={12} />
          </button>
        </div>
      </header>

      <div className="widget-filter-bar" role="group" aria-label={t.widget.providerFilter}>
        {filterOptions.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`widget-filter-pill${filter === opt.id ? " is-selected" : ""}`}
            onClick={() => setFilter(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {mode === "compact" ? (
        <div className="widget-compact">
          {!compactTarget ? (
            <span className="row-note">{t.widget.empty}</span>
          ) : (
            <>
              <div className="widget-compact__head">
                <div className="widget-row__id">
                  <ProviderBadge provider={compactTarget.provider} />
                  <strong title={compactTarget.label}>{compactTarget.label}</strong>
                </div>
                {compactTarget.canSwitch && (
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    style={{ height: 22, padding: "0 8px", fontSize: 11 }}
                    onClick={() => {
                      if (compactTarget.provider === "codex") {
                        void window.orchestrator.switchAccount(compactTarget.id);
                      } else if (compactTarget.provider === "claude") {
                        void window.orchestrator.switchClaudeAccount(compactTarget.id);
                      }
                    }}
                  >
                    <ArrowLeftRight size={10} />
                    {t.row.switch}
                  </button>
                )}
              </div>

              <div className="widget-meters">
                <WidgetMeter
                  label={t.row.window5h}
                  kind="5h"
                  pct={compactTarget.primaryRemainingPct}
                  reset={formatCountdown(compactTarget.primaryResetAt, compactTarget.primaryResetAfterSeconds, nowMs, lang)}
                  color={compactTarget.provider === "claude" ? "var(--claude)" : compactTarget.provider === "antigravity" ? "var(--antigravity)" : "var(--accent)"}
                />
                <WidgetMeter
                  label={t.row.window7d}
                  kind="7d"
                  pct={compactTarget.weeklyRemainingPct}
                  reset={formatCountdown(compactTarget.weeklyResetAt, compactTarget.weeklyResetAfterSeconds, nowMs, lang)}
                  color="var(--weekly)"
                  burn={computeWeeklyBurnWindows({
                    weeklyRemainingPct: compactTarget.weeklyRemainingPct,
                    weeklyResetAt: compactTarget.weeklyResetAt,
                    weeklyResetAfterSeconds: compactTarget.weeklyResetAfterSeconds,
                    weeklyPctPerFiveHour: compactTarget.weeklyPctPerFiveHour,
                    nowMs
                  })}
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="widget-list">
          {state.resetForecast.status === "ok" && state.burnReminder.effectiveProb24h !== null && (
            <div className={`widget-forecast-strip widget-forecast-strip--${tier} tabular`}>
              <span>
                {t.forecast.likelihood[tier]}
              </span>
              <strong>
                {t.forecast.prob24h}: {state.burnReminder.effectiveProb24h}%
                {state.burnReminder.effectiveProb48h !== null ? ` · ${t.forecast.prob48h}: ${state.burnReminder.effectiveProb48h}%` : ""}
              </strong>
            </div>
          )}

          {showCodex && state.accounts.map((acc) => {
            const p5 = acc.cachedUsage?.primaryWindow ? remainingPercent(acc.cachedUsage.primaryWindow.usedPercent) : null;
            const p7 = acc.cachedUsage?.secondaryWindow ? remainingPercent(acc.cachedUsage.secondaryWindow.usedPercent) : null;
            const burn = computeWeeklyBurnWindows({
              weeklyRemainingPct: p7,
              weeklyResetAt: acc.cachedUsage?.secondaryWindow?.resetAt ?? null,
              weeklyResetAfterSeconds: acc.cachedUsage?.secondaryWindow?.resetAfterSeconds ?? null,
              weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour,
              nowMs
            });
            const isActive = acc.id === state.activeAccountId;
            const display = accountDisplayName(acc, state.settings.maskEmails);
            return (
              <div className={`widget-item${isActive ? " is-active" : ""}`} key={acc.id}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <ProviderBadge provider="codex" />
                    <strong title={display}>{display}</strong>
                  </div>
                  {!isActive && acc.rawAuthJson && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      style={{ height: 21, padding: "0 7px", fontSize: 10.5 }}
                      onClick={() => void window.orchestrator.switchAccount(acc.id)}
                    >
                      <ArrowLeftRight size={10} />
                      {t.row.switch}
                    </button>
                  )}
                </div>
                <div className="widget-meters">
                  <WidgetMeter
                    label="5h"
                    kind="5h"
                    pct={p5}
                    reset={formatCountdown(acc.cachedUsage?.primaryWindow?.resetAt ?? null, acc.cachedUsage?.primaryWindow?.resetAfterSeconds ?? null, nowMs, lang)}
                    color="var(--accent)"
                  />
                  <WidgetMeter
                    label="7d"
                    kind="7d"
                    pct={p7}
                    reset={formatCountdown(acc.cachedUsage?.secondaryWindow?.resetAt ?? null, acc.cachedUsage?.secondaryWindow?.resetAfterSeconds ?? null, nowMs, lang)}
                    color="var(--weekly)"
                    burn={burn}
                  />
                </div>
              </div>
            );
          })}

          {showClaude && state.claudeAccounts.map((acc) => {
            const p5 = acc.cachedUsage?.primaryWindow ? remainingPercent(acc.cachedUsage.primaryWindow.usedPercent) : null;
            const p7 = acc.cachedUsage?.secondaryWindow ? remainingPercent(acc.cachedUsage.secondaryWindow.usedPercent) : null;
            const burn = computeWeeklyBurnWindows({
              weeklyRemainingPct: p7,
              weeklyResetAt: acc.cachedUsage?.secondaryWindow?.resetAt ?? null,
              weeklyResetAfterSeconds: acc.cachedUsage?.secondaryWindow?.resetAfterSeconds ?? null,
              weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour,
              nowMs
            });
            const display = accountDisplayName(acc, state.settings.maskEmails);
            return (
              <div className={`widget-item${acc.id === state.activeClaudeAccountId ? " is-active" : ""}`} key={acc.id}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <ProviderBadge provider="claude" />
                    <strong title={display}>{display}</strong>
                  </div>
                </div>
                <div className="widget-meters">
                  <WidgetMeter label="5h" kind="5h" pct={p5} reset={formatCountdown(acc.cachedUsage?.primaryWindow?.resetAt ?? null, null, nowMs, lang)} color="var(--claude)" />
                  <WidgetMeter label="7d" kind="7d" pct={p7} reset={formatCountdown(acc.cachedUsage?.secondaryWindow?.resetAt ?? null, null, nowMs, lang)} color="var(--weekly)" burn={burn} />
                </div>
              </div>
            );
          })}

          {showAntigravity && state.antigravity.status === "connected" && state.antigravity.groups.map((g) => {
            const five = g.buckets.find((b) => b.window === "5h");
            const week = g.buckets.find((b) => b.window === "weekly");
            const burn = computeWeeklyBurnWindows({
              weeklyRemainingPct: week?.remainingPercent ?? null,
              weeklyResetAt: week?.resetAt ?? null,
              weeklyPctPerFiveHour: getAntigravityPctPerFiveHour(g.name, state.settings),
              nowMs
            });
            return (
              <div className="widget-item" key={g.name}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <ProviderBadge provider="antigravity" />
                    <strong title={g.name}>{g.name}</strong>
                  </div>
                </div>
                <div className="widget-meters">
                  <WidgetMeter label="5h" kind="5h" pct={five?.remainingPercent ?? null} reset={formatCountdown(five?.resetAt ?? null, null, nowMs, lang)} color="var(--antigravity)" />
                  <WidgetMeter label="7d" kind="7d" pct={week?.remainingPercent ?? null} reset={formatCountdown(week?.resetAt ?? null, null, nowMs, lang)} color="var(--weekly)" burn={burn} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function WidgetMeter({
  label,
  kind,
  pct,
  reset,
  color,
  burn
}: {
  label: string;
  kind: "5h" | "7d";
  pct: number | null;
  reset: string | null;
  color: string;
  burn?: { label: string; atRisk: boolean } | null;
}) {
  return (
    <div className="meter">
      <div className="meter__head" style={{ fontSize: 10.5, height: 15 }}>
        <span className="meter__left">
          <span className="widget-meter-label">
            {kind === "5h" ? <Clock size={9} strokeWidth={2} /> : <CalendarRange size={9} strokeWidth={2} />}
            {label}
          </span>
          {reset && <span className="meter__reset tabular">{reset}</span>}
        </span>
        <span className="meter__pct tabular" style={{ fontSize: 11 }}>
          {pct !== null ? `${Math.round(pct)}%` : "-"}
        </span>
      </div>
      <div className="meter__track" style={{ height: 4 }}>
        {pct !== null ? (
          <div className="meter__fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: quotaBarColor(pct, color) }} />
        ) : (
          <div className="meter__empty" />
        )}
      </div>
      {burn && (
        <div className="meter__meta">
          <span className={`burn-chip tabular${burn.atRisk ? " is-risk" : ""}`}>
            <Flame size={8} strokeWidth={2.1} />
            {burn.label}
          </span>
        </div>
      )}
    </div>
  );
}
