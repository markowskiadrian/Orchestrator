import { Clock, ExternalLink, Flame, RefreshCw, ShieldCheck, TrendingUp } from "lucide-react";
import { computePoolBurnWindows } from "../../electron/core/burn-calc";
import { CODEX_RESET_SITE_URL } from "../../electron/core/codex-reset-forecast";
import type { ForecastLikelihoodTier, OrchestratorState } from "../../electron/core/types";
import { formatCountdown, formatTimeShort } from "../lib/format";
import { getStrings } from "../lib/i18n";

interface Props {
  state: OrchestratorState;
  nowMs: number;
  onRefresh: () => void;
}

function tierBadgeMeta(tier: ForecastLikelihoodTier): {
  pillClass: string;
  dotClass: string;
  Icon: typeof ShieldCheck;
} {
  switch (tier) {
    case "veryLikely":
      return { pillClass: "pill pill--danger", dotClass: "dot dot--exhausted", Icon: Flame };
    case "likely":
      return { pillClass: "pill pill--warning", dotClass: "dot dot--pending", Icon: TrendingUp };
    case "possible":
      return { pillClass: "pill pill--lilac", dotClass: "dot dot--antigravity", Icon: Clock };
    default:
      return { pillClass: "pill", dotClass: "dot dot--codex", Icon: ShieldCheck };
  }
}

function metricTierClass(value: number | null, kind: "24h" | "48h"): string {
  if (value === null) return "";
  if (kind === "24h") {
    if (value >= 65) return " forecast-metric--veryLikely";
    if (value >= 40) return " forecast-metric--likely";
    if (value >= 20) return " forecast-metric--possible";
    return "";
  }
  if (value >= 60) return " forecast-metric--likely";
  if (value >= 35) return " forecast-metric--possible";
  return "";
}

export function ResetForecastCard({ state, nowMs, onRefresh }: Props) {
  const { resetForecast, burnReminder, isRefreshingForecast, settings } = state;
  const t = getStrings(settings.language);
  const lang = settings.language;

  const poolBurn = computePoolBurnWindows(state.accounts, settings.weeklyPctPerFiveHour, nowMs);
  const tier = burnReminder.likelihoodTier;
  const tierMeta = tierBadgeMeta(tier);
  const TierIcon = tierMeta.Icon;

  const windowSummary = (() => {
    if (resetForecast.status === "idle" || (isRefreshingForecast && !resetForecast.fetchedAt)) {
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
    <section className={`forecast-card forecast-card--${tier}`}>
      <div className="forecast-card__head">
        <div className="forecast-card__title">
          <span className={tierMeta.dotClass} />
          <strong>{t.forecast.title}</strong>
          {resetForecast.status === "ok" && (
            <span className={tierMeta.pillClass}>
              <TierIcon size={10} strokeWidth={2.2} />
              <span>{t.forecast.likelihood[tier]}</span>
            </span>
          )}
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
        <div className={`forecast-metric${metricTierClass(p24, "24h")}`}>
          <span>{t.forecast.prob24h}</span>
          <strong>{p24 !== null ? `${p24}%` : "—"}</strong>
        </div>
        <div className={`forecast-metric${metricTierClass(p48, "48h")}`}>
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

      {resetForecast.status === "ok" && (
        <div className={`forecast-hint forecast-hint--${tier}`}>
          {t.forecast.likelihoodHint[tier]}
        </div>
      )}

      {resetForecast.activeSignal && (
        <div className="forecast-signal">{resetForecast.activeSignal.summary}</div>
      )}
    </section>
  );
}
