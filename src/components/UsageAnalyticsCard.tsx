import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { OrchestratorState } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface Props {
  state: OrchestratorState;
  onRefresh: () => void;
}

type RangeKey = "7d" | "30d" | "90d";

const MODEL_COLORS = [
  "var(--accent)",
  "var(--weekly)",
  "var(--antigravity)",
  "var(--claude)",
  "var(--ink-faint)"
];

function formatUsd(val: number): string {
  if (val >= 100) return `$${val.toFixed(0)}`;
  if (val >= 10) return `$${val.toFixed(1)}`;
  return `$${val.toFixed(2)}`;
}

function formatTokensCompact(count: number): string {
  if (count >= 1_000_000_000) return `${(count / 1_000_000_000).toFixed(2)}B`;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}K`;
  return `${count}`;
}

export function UsageAnalyticsCard({ state, onRefresh }: Props) {
  const { usageAnalytics, isRefreshingAnalytics, settings } = state;
  const t = getStrings(settings.language);
  const [range, setRange] = useState<RangeKey>("30d");

  const rangeUsd =
    range === "7d"
      ? usageAnalytics.last7dUsd
      : range === "90d"
        ? usageAnalytics.last90dUsd
        : usageAnalytics.last30dUsd;

  const rangeTokens =
    range === "7d"
      ? usageAnalytics.last7dTokens
      : range === "90d"
        ? usageAnalytics.last90dTokens
        : usageAnalytics.last30dTokens;

  const totalModelUsd = usageAnalytics.models30d.reduce((sum, m) => sum + m.estimatedUsd, 0);
  const topModel = usageAnalytics.models30d[0] ?? null;
  const topModelShare =
    topModel && totalModelUsd > 0 ? Math.round((topModel.estimatedUsd / totalModelUsd) * 100) : null;

  const hasData = usageAnalytics.status === "ok" && (usageAnalytics.last90dTokens > 0 || usageAnalytics.heatmap84d.length > 0);

  return (
    <section className="analytics-card">
      <div className="analytics-card__head">
        <div className="analytics-card__title">
          <strong>{t.analytics.title}</strong>
          {usageAnalytics.status === "ok" && (
            <span className="pill">{t.analytics.localOnly}</span>
          )}
        </div>

        <div className="analytics-card__actions">
          <div className="segmented">
            {(["7d", "30d", "90d"] as RangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                className={range === key ? "is-selected" : ""}
                onClick={() => setRange(key)}
              >
                {key}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="icon-btn"
            disabled={isRefreshingAnalytics}
            onClick={onRefresh}
            title={t.row.refresh}
            aria-label={t.row.refresh}
          >
            <RefreshCw size={13} strokeWidth={1.75} className={isRefreshingAnalytics ? "spin" : ""} />
          </button>
        </div>
      </div>

      {!hasData ? (
        <div className="analytics-empty">
          {isRefreshingAnalytics || usageAnalytics.status === "idle"
            ? t.analytics.scanning
            : usageAnalytics.status === "error"
              ? usageAnalytics.errorMessage ?? t.antigravity.error
              : t.analytics.empty}
        </div>
      ) : (
        <>
          <div className={`analytics-kpis tabular${settings.showCostEstimate ? "" : " analytics-kpis--compact"}`}>
            {settings.showCostEstimate && (
              <div className="analytics-kpi">
                <span>{t.analytics.estCost} ({range})</span>
                <strong>{formatUsd(rangeUsd)}</strong>
                <small>{t.analytics.today}: {formatUsd(usageAnalytics.todayUsd)}</small>
              </div>
            )}

            <div className="analytics-kpi">
              <span>{t.analytics.tokens} ({range})</span>
              <strong>{formatTokensCompact(rangeTokens)}</strong>
              <small>{usageAnalytics.cacheHitRatePct}% {t.analytics.cached}</small>
            </div>

            <div className="analytics-kpi">
              <span>{t.analytics.streak}</span>
              <strong>{usageAnalytics.currentStreakDays}d</strong>
              <small>{usageAnalytics.activeDays90d} {t.analytics.activeDays}</small>
            </div>

            <div className="analytics-kpi">
              <span>{t.analytics.topModel}</span>
              <strong title={topModel?.model ?? "-"}>{topModel?.model ?? "-"}</strong>
              <small>{topModelShare !== null ? `${topModelShare}% ${t.analytics.ofSpend}` : "-"}</small>
            </div>
          </div>

          {settings.showActivityHeatmap && usageAnalytics.heatmap84d.length > 0 && (
            <div className="heatmap-block">
              <div className="heatmap-grid" role="img" aria-label={t.analytics.heatmapLabel}>
                {usageAnalytics.heatmap84d.map((day) => {
                  const titleParts = [
                    day.date,
                    `${formatTokensCompact(day.totalTokens)} tok`,
                    settings.showCostEstimate ? `~${formatUsd(day.estimatedUsd)}` : null,
                    `${day.calls} ${t.analytics.turns}`
                  ].filter(Boolean);
                  return (
                    <span
                      key={day.date}
                      className={`heatmap-cell heatmap-cell--l${day.level}`}
                      title={titleParts.join(" · ")}
                    />
                  );
                })}
              </div>
              <div className="heatmap-legend">
                <span>{t.analytics.weeks12}</span>
                <div className="heatmap-legend__scale" aria-hidden="true">
                  <span>{t.analytics.less}</span>
                  <span className="heatmap-cell heatmap-cell--l0" />
                  <span className="heatmap-cell heatmap-cell--l1" />
                  <span className="heatmap-cell heatmap-cell--l2" />
                  <span className="heatmap-cell heatmap-cell--l3" />
                  <span className="heatmap-cell heatmap-cell--l4" />
                  <span>{t.analytics.more}</span>
                </div>
              </div>
            </div>
          )}

          {usageAnalytics.models30d.length > 0 && totalModelUsd > 0 && (
            <div className="model-share">
              <div className="model-share__bar" aria-hidden="true">
                {usageAnalytics.models30d.map((m, idx) => {
                  const pct = Math.max(2, (m.estimatedUsd / totalModelUsd) * 100);
                  return (
                    <span
                      key={`${m.provider}:${m.model}`}
                      style={{
                        width: `${pct}%`,
                        background: MODEL_COLORS[idx % MODEL_COLORS.length]
                      }}
                      title={`${m.model}: ${Math.round((m.estimatedUsd / totalModelUsd) * 100)}%`}
                    />
                  );
                })}
              </div>
              <div className="model-share__legend tabular">
                {usageAnalytics.models30d.slice(0, 4).map((m, idx) => {
                  const pct = Math.round((m.estimatedUsd / totalModelUsd) * 100);
                  return (
                    <span key={`${m.provider}:${m.model}`} className="model-share__item">
                      <i style={{ background: MODEL_COLORS[idx % MODEL_COLORS.length] }} />
                      <span>{m.model}</span>
                      <strong>{pct}%</strong>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          <div className="analytics-note">{t.analytics.privacyNote}</div>
        </>
      )}
    </section>
  );
}
