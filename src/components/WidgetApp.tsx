import { useEffect, useState } from "react";
import { ExternalLink, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { computeWeeklyBurnWindows } from "../../electron/core/burn-calc";
import { remainingPercent } from "../../electron/core/ordering";
import { selectCompactWidgetTarget } from "../../electron/core/widget-logic";
import type { OrchestratorState } from "../../electron/core/types";
import { formatCountdown, quotaBarColor } from "../lib/format";
import { getStrings } from "../lib/i18n";

function OpenMainIcon() {
  return <ExternalLink size={12} />;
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
  const compactTarget = selectCompactWidgetTarget(state, nowMs);

  const toggleMode = () => {
    void window.orchestrator.setWidgetMode(mode === "compact" ? "advanced" : "compact");
  };

  return (
    <div className="widget-shell">
      <header className="widget-bar">
        <div className="widget-bar__left">
          <img src="./icon.png" alt="" className="widget-icon" />
          <span className="widget-title">Orchestrator</span>
          {mode === "compact" && compactTarget && (
            <span className={`pill${compactTarget.reason === "full" ? " pill--accent" : ""}`}>
              {compactTarget.reason === "full"
                ? t.widget.fullReady
                : compactTarget.reason === "soonestReset"
                  ? t.widget.nextReset
                  : t.widget.active}
            </span>
          )}
        </div>

        <div className="widget-bar__actions">
          <button
            type="button"
            className="widget-btn"
            onClick={toggleMode}
            title={mode === "compact" ? t.widget.advanced : t.widget.compact}
          >
            {mode === "compact" ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.refreshAll()}
            title={t.row.refresh}
          >
            <RefreshCw size={12} className={state.isRefreshing ? "spin" : ""} />
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.focusMainWindow("overview")}
            title={t.widget.openMain}
          >
            <OpenMainIcon />
          </button>
          <button
            type="button"
            className="widget-btn"
            onClick={() => void window.orchestrator.toggleWidget(false)}
            title="Close"
          >
            <X size={12} />
          </button>
        </div>
      </header>

      {mode === "compact" ? (
        <div className="widget-compact">
          {!compactTarget ? (
            <span className="row-note">{t.widget.empty}</span>
          ) : (
            <>
              <div className="widget-compact__head">
                <div className="widget-row__id">
                  <span
                    className={`dot dot--${compactTarget.provider}`}
                  />
                  <strong>{compactTarget.label}</strong>
                </div>
                {compactTarget.canSwitch && (
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => {
                      if (compactTarget.provider === "codex") {
                        void window.orchestrator.switchAccount(compactTarget.id);
                      } else if (compactTarget.provider === "claude") {
                        void window.orchestrator.switchClaudeAccount(compactTarget.id);
                      }
                    }}
                  >
                    {t.row.switch}
                  </button>
                )}
              </div>

              <div className="widget-meters">
                <WidgetMeter
                  label={t.row.window5h}
                  pct={compactTarget.primaryRemainingPct}
                  reset={formatCountdown(compactTarget.primaryResetAt, compactTarget.primaryResetAfterSeconds, nowMs, lang)}
                  color={compactTarget.provider === "claude" ? "var(--claude)" : compactTarget.provider === "antigravity" ? "var(--antigravity)" : "var(--accent)"}
                />
                <WidgetMeter
                  label={t.row.window7d}
                  pct={compactTarget.weeklyRemainingPct}
                  reset={formatCountdown(compactTarget.weeklyResetAt, compactTarget.weeklyResetAfterSeconds, nowMs, lang)}
                  color="var(--weekly)"
                  burnLabel={
                    computeWeeklyBurnWindows({
                      weeklyRemainingPct: compactTarget.weeklyRemainingPct,
                      weeklyResetAt: compactTarget.weeklyResetAt,
                      weeklyResetAfterSeconds: compactTarget.weeklyResetAfterSeconds,
                      weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour,
                      nowMs
                    })?.label ?? null
                  }
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="widget-list">
          {state.resetForecast.status === "ok" && state.burnReminder.effectiveProb24h !== null && (
            <div className="widget-forecast-strip tabular">
              <span>{t.forecast.title}</span>
              <strong>
                {t.forecast.prob24h}: {state.burnReminder.effectiveProb24h}%
                {state.burnReminder.effectiveProb48h !== null ? ` · ${t.forecast.prob48h}: ${state.burnReminder.effectiveProb48h}%` : ""}
              </strong>
            </div>
          )}

          {state.accounts.map((acc) => {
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
            return (
              <div className={`widget-item${isActive ? " is-active" : ""}`} key={acc.id}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <span className="dot dot--codex" />
                    <strong>{acc.label}</strong>
                    {burn && <span className={`burn-chip tabular${burn.atRisk ? " is-risk" : ""}`}>{burn.label}</span>}
                  </div>
                  {!isActive && acc.rawAuthJson && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      style={{ height: 22, padding: "0 8px", fontSize: 11 }}
                      onClick={() => void window.orchestrator.switchAccount(acc.id)}
                    >
                      {t.row.switch}
                    </button>
                  )}
                </div>
                <div className="widget-meters">
                  <WidgetMeter
                    label="5h"
                    pct={p5}
                    reset={formatCountdown(acc.cachedUsage?.primaryWindow?.resetAt ?? null, acc.cachedUsage?.primaryWindow?.resetAfterSeconds ?? null, nowMs, lang)}
                    color="var(--accent)"
                  />
                  <WidgetMeter
                    label="7d"
                    pct={p7}
                    reset={formatCountdown(acc.cachedUsage?.secondaryWindow?.resetAt ?? null, acc.cachedUsage?.secondaryWindow?.resetAfterSeconds ?? null, nowMs, lang)}
                    color="var(--weekly)"
                  />
                </div>
              </div>
            );
          })}

          {state.claudeAccounts.map((acc) => {
            const p5 = acc.cachedUsage?.primaryWindow ? remainingPercent(acc.cachedUsage.primaryWindow.usedPercent) : null;
            const p7 = acc.cachedUsage?.secondaryWindow ? remainingPercent(acc.cachedUsage.secondaryWindow.usedPercent) : null;
            return (
              <div className={`widget-item${acc.id === state.activeClaudeAccountId ? " is-active" : ""}`} key={acc.id}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <span className="dot dot--claude" />
                    <strong>{acc.label}</strong>
                  </div>
                </div>
                <div className="widget-meters">
                  <WidgetMeter label="5h" pct={p5} reset={formatCountdown(acc.cachedUsage?.primaryWindow?.resetAt ?? null, null, nowMs, lang)} color="var(--claude)" />
                  <WidgetMeter label="7d" pct={p7} reset={formatCountdown(acc.cachedUsage?.secondaryWindow?.resetAt ?? null, null, nowMs, lang)} color="var(--weekly)" />
                </div>
              </div>
            );
          })}

          {state.antigravity.status === "connected" && state.antigravity.groups.map((g) => {
            const five = g.buckets.find((b) => b.window === "5h");
            const week = g.buckets.find((b) => b.window === "weekly");
            return (
              <div className="widget-item" key={g.name}>
                <div className="widget-item__top">
                  <div className="widget-row__id">
                    <span className="dot dot--antigravity" />
                    <strong>AG · {g.name}</strong>
                  </div>
                </div>
                <div className="widget-meters">
                  <WidgetMeter label="5h" pct={five?.remainingPercent ?? null} reset={formatCountdown(five?.resetAt ?? null, null, nowMs, lang)} color="var(--antigravity)" />
                  <WidgetMeter label="7d" pct={week?.remainingPercent ?? null} reset={formatCountdown(week?.resetAt ?? null, null, nowMs, lang)} color="var(--weekly)" />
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
  pct,
  reset,
  color,
  burnLabel
}: {
  label: string;
  pct: number | null;
  reset: string | null;
  color: string;
  burnLabel?: string | null;
}) {
  return (
    <div className="meter">
      <div className="meter__head" style={{ fontSize: 10.5 }}>
        <span className="meter__left">
          <span>{label}</span>
          {reset && <span className="meter__reset tabular">{reset}</span>}
          {burnLabel && <span className="burn-chip tabular">{burnLabel}</span>}
        </span>
        <span className="meter__pct tabular" style={{ fontSize: 11 }}>
          {pct !== null ? `${Math.round(pct)}%` : "—"}
        </span>
      </div>
      <div className="meter__track" style={{ height: 4 }}>
        {pct !== null ? (
          <div className="meter__fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: quotaBarColor(pct, color) }} />
        ) : (
          <div className="meter__empty" />
        )}
      </div>
    </div>
  );
}


