import { useState } from "react";
import { Download, Flame, KeyRound, MoreHorizontal, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { AppLanguage } from "../../electron/core/types";
import { computeWeeklyBurnWindows } from "../../electron/core/burn-calc";
import { computeWeeklyPacing, formatCountdown, quotaBarColor } from "../lib/format";
import { getStrings } from "../lib/i18n";

export interface QuotaMeter {
  label: string;
  remainingPercent: number | null;
  resetAt: string | null;
  resetAfterSeconds?: number | null;
  resetLabel?: string | null;
  baseColor: string;
  showPacing?: boolean;
  windowSeconds?: number;
  weeklyPctPerFiveHour?: number;
}

interface QuotaRowProps {
  lang: AppLanguage;
  dotClass: string;
  title: string;
  subtitle?: string | null;
  badge?: { text: string; variant: "accent" | "claude" | "lilac" | "warning" | "danger" | "neutral" } | null;
  plan?: string | null;
  isActive?: boolean;
  isLinked?: boolean;
  unlinkedNote?: string;
  meters: QuotaMeter[];
  nowMs: number;
  primaryAction?: {
    label: string;
    primary?: boolean;
    disabled?: boolean;
    onClick: () => void;
  } | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onWarmup?: () => void;
  isWarming?: boolean;
  onReauth?: () => void;
  onRename?: (nextName: string) => void;
  onExport?: () => void;
  onDelete?: () => void;
}

export function QuotaRow({
  lang,
  dotClass,
  title,
  subtitle,
  badge,
  plan,
  isActive = false,
  isLinked = true,
  unlinkedNote,
  meters,
  nowMs,
  primaryAction,
  onRefresh,
  isRefreshing = false,
  onWarmup,
  isWarming = false,
  onReauth,
  onRename,
  onExport,
  onDelete
}: QuotaRowProps) {
  const t = getStrings(lang);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);

  const hasMenu = Boolean(onRefresh || onWarmup || onReauth || onRename || onExport || onDelete);

  const commitRename = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== title && onRename) onRename(trimmed);
    setEditing(false);
  };

  const badgeClass = badge
    ? badge.variant === "neutral" ? "pill" : `pill pill--${badge.variant}`
    : "";

  return (
    <div className={`quota-row${isActive ? " quota-row--active" : ""}`}>
      <div className="quota-row__id">
        <div className="quota-row__title">
          <span className={dotClass} />
          {editing ? (
            <input
              type="text"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setEditing(false);
              }}
              style={{ height: 24, padding: "0 7px", width: 140 }}
            />
          ) : (
            <strong>{title}</strong>
          )}
          {plan && <span className="pill">{plan}</span>}
          {badge && <span className={badgeClass}>{badge.text}</span>}
        </div>
        {subtitle && <div className="quota-row__sub">{subtitle}</div>}
      </div>

      <div>
        {!isLinked ? (
          <span className="row-note">{unlinkedNote ?? t.row.unlinkedNote}</span>
        ) : (
          <div className="meter-pair">
            {meters.slice(0, 2).map((meter) => {
              const reset =
                formatCountdown(meter.resetAt, meter.resetAfterSeconds ?? null, nowMs, lang) ??
                meter.resetLabel ??
                null;
              const pct = meter.remainingPercent;
              const pacing = meter.showPacing
                ? computeWeeklyPacing(
                    pct,
                    meter.resetAt,
                    meter.resetAfterSeconds ?? null,
                    meter.windowSeconds ?? 604_800,
                    nowMs
                  )
                : null;
              const paceClass = pacing
                ? pacing.deltaPct > 8
                  ? "is-over"
                  : pacing.deltaPct < -8
                    ? "is-under"
                    : "is-even"
                : "";
              const paceLabel = pacing
                ? pacing.deltaPct > 0
                  ? `+${pacing.deltaPct}%`
                  : `${pacing.deltaPct}%`
                : null;
              const burn = meter.showPacing && meter.weeklyPctPerFiveHour
                ? computeWeeklyBurnWindows({
                    weeklyRemainingPct: pct,
                    weeklyResetAt: meter.resetAt,
                    weeklyResetAfterSeconds: meter.resetAfterSeconds ?? null,
                    weeklyPctPerFiveHour: meter.weeklyPctPerFiveHour,
                    nowMs
                  })
                : null;

              return (
                <div className="meter" key={meter.label}>
                  <div className="meter__head">
                    <span className="meter__left">
                      <span>{meter.label}</span>
                      {reset && <span className="meter__reset tabular">{reset}</span>}
                      {pacing && paceLabel && (
                        <span
                          className={`meter__pace-tag tabular ${paceClass}`}
                          title={t.row.paceTooltip(pacing.usedPct, pacing.elapsedPct)}
                        >
                          {paceLabel}
                        </span>
                      )}
                      {burn && (
                        <span
                          className={`burn-chip tabular${burn.atRisk ? " is-risk" : ""}`}
                          title={
                            burn.atRisk
                              ? `${t.row.burnTooltip(burn.windowsNeeded, burn.windowsAvailable, burn.weeklyRemainingPct)} — ${t.row.burnRisk}`
                              : t.row.burnTooltip(burn.windowsNeeded, burn.windowsAvailable, burn.weeklyRemainingPct)
                          }
                        >
                          {burn.label}
                        </span>
                      )}
                    </span>
                    <span
                      className="meter__pct tabular"
                      style={{ color: pct !== null ? quotaBarColor(pct, "var(--ink-strong)") : "var(--ink-faint)" }}
                    >
                      {pct !== null ? `${Math.round(pct)}%` : "—"}
                    </span>
                  </div>
                  <div className="meter__track">
                    {pct !== null ? (
                      <div
                        className="meter__fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, pct))}%`,
                          background: quotaBarColor(pct, meter.baseColor)
                        }}
                      />
                    ) : (
                      <div className="meter__empty" />
                    )}
                    {pacing && (
                      <span
                        className="meter__pace-tick"
                        style={{ left: `${Math.max(1, Math.min(99, pacing.expectedRemainingPct))}%` }}
                        title={t.row.paceTooltip(pacing.usedPct, pacing.elapsedPct)}
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="quota-row__actions">
        {primaryAction && (
          <button
            type="button"
            className={`btn btn--sm${primaryAction.primary ? " btn--primary" : ""}`}
            disabled={primaryAction.disabled}
            onClick={primaryAction.onClick}
          >
            {primaryAction.label}
          </button>
        )}

        {hasMenu && (
          <button
            type="button"
            className="icon-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Actions"
          >
            <MoreHorizontal size={15} />
          </button>
        )}

        {menuOpen && (
          <div className="menu-popover" onMouseLeave={() => setMenuOpen(false)}>
            {onRefresh && (
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => { setMenuOpen(false); onRefresh(); }}
              >
                <RefreshCw size={13} className={isRefreshing ? "spin" : ""} />
                {t.row.refresh}
              </button>
            )}
            {onWarmup && (
              <button
                type="button"
                disabled={isWarming}
                onClick={() => { setMenuOpen(false); onWarmup(); }}
              >
                <Flame size={13} className={isWarming ? "spin" : ""} />
                {t.row.warmup}
              </button>
            )}
            {onReauth && (
              <button
                type="button"
                onClick={() => { setMenuOpen(false); onReauth(); }}
              >
                <KeyRound size={13} />
                {t.row.reauth}
              </button>
            )}
            {onRename && (
              <button
                type="button"
                onClick={() => { setMenuOpen(false); setDraft(title); setEditing(true); }}
              >
                <Pencil size={13} />
                {t.row.rename}
              </button>
            )}
            {onExport && (
              <button
                type="button"
                onClick={() => { setMenuOpen(false); onExport(); }}
              >
                <Download size={13} />
                {t.row.exportAuth}
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                className="is-danger"
                onClick={() => { setMenuOpen(false); onDelete(); }}
              >
                <Trash2 size={13} />
                {t.row.remove}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
