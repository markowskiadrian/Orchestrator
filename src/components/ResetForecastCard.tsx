import { ExternalLink, RefreshCw } from "lucide-react";
import { computePoolBurnWindows } from "../../electron/core/burn-calc";
import { CODEX_RESET_SITE_URL } from "../../electron/core/codex-reset-forecast";
import type { OrchestratorState } from "../../electron/core/types";
import { formatCountdown, formatTimeShort } from "../lib/format";
import { getStrings } from "../lib/i18n";

interface Props {
  state: OrchestratorState;
  nowMs: number;
  onRefresh: () => void;
}

export function ResetForecastCard({ state, nowMs, onRefresh }: Props) {
  const { resetForecast, burnReminder, isRefreshingForecast, settings } = state;
  const t = getStrings(settings.language);
  const lang = settings.language;

  const poolBurn = computePoolBurnWindows(state.accounts, settings.weeklyPctPerFiveHour, nowMs);

  const badge = (() => {
    switch (burnReminder.level) {
      case "burnNow": return { text: t.forecast.burnNow, cls: "pill pill--danger" };
      case "burnSoon": return { text: t.forecast.burnSoon, cls: "pill pill--warning" };
      case "watch": return { text: t.forecast.watch, cls: "pill pill--lilac" };
      default: return { text: t.forecast.calm, cls: "pill pill--accent" };
    }
  })();

  const windowSummary = (() => {
    if (resetForecast.status === "idle" || isRefreshingForecast && !resetForecast.fetchedAt) {
      return t.forecast.loading;
    }
    if (resetForecast.status === "error") {
      return resetForecast.errorMessage ?? t.antigravity.error;
    }
    if (resetForecast.isEstimatedOverdue) {
      return t.forecast.overdue;
    }
    if (resetForecast.estimatedNextStartAt) {
      const time = formatTimeShort(resetForecast.estimatedNextStartAt, lang);
      const cd = formatCountdown(resetForecast.estimatedNextStartAt, null, nowMs, lang);
      return cd ? `${time} (${cd})` : time ?? "—";
    }
    return resetForecast.typicalWindow?.label ?? "—";
  })();

  const p24 = burnReminder.effectiveProb24h;
  const p48 = burnReminder.effectiveProb48h;

  return (
    <section className="forecast-card">
      <div className="forecast-card__head">
        <div className="forecast-card__title">
          <span className={`dot${burnReminder.level === "burnNow" ? " dot--exhausted" : burnReminder.level === "burnSoon" ? " dot--pending" : " dot--codex"}`} />
          <strong>{t.forecast.title}</strong>
          {resetForecast.status === "ok" && <span className={badge.cls}>{badge.text}</span>}
        </div>

        <div className="forecast-card__actions">
          <button
            type="button"
            className="icon-btn"
            disabled={isRefreshingForecast}
            onClick={onRefresh}
            title={t.row.refresh}
            aria-label={t.row.refresh}
          >
            <RefreshCw size={13} strokeWidth={1.75} className={isRefreshingForecast ? "spin" : ""} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void window.orchestrator.openExternal(resetForecast.latestAlertUrl || CODEX_RESET_SITE_URL)}
            title={t.forecast.openSite}
            aria-label={t.forecast.openSite}
          >
            <ExternalLink size={13} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="forecast-card__metrics tabular">
        <div className="forecast-metric">
          <span>{t.forecast.prob24h}</span>
          <strong>{p24 !== null ? `${p24}%` : "—"}</strong>
        </div>
        <div className="forecast-metric">
          <span>{t.forecast.prob48h}</span>
          <strong>{p48 !== null ? `${p48}%` : "—"}</strong>
        </div>
        <div className="forecast-metric forecast-metric--wide">
          <span>{t.forecast.estWindow}</span>
          <strong>{windowSummary}</strong>
        </div>
        {poolBurn.accountCount > 0 && (
          <div className="forecast-metric">
            <span>{t.forecast.poolBurn}</span>
            <strong style={{ color: poolBurn.atRiskCount > 0 ? "var(--warning)" : "var(--ink-strong)" }}>
              ~{poolBurn.totalNeeded}×5h
            </strong>
          </div>
        )}
      </div>

      {resetForecast.activeSignal && (
        <div className="forecast-signal">{resetForecast.activeSignal.summary}</div>
      )}
    </section>
  );
}
