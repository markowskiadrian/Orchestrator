import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Crown,
  Download,
  Flame,
  KeyRound,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
  User,
  Users,
  XCircle
} from "lucide-react";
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

export type BadgeIconKind = "active" | "oauth" | "limit" | "warn" | "error";

interface QuotaRowProps {
  lang: AppLanguage;
  dotClass?: string;
  title: string;
  subtitle?: string | null;
  badge?: {
    text: string;
    variant: "accent" | "claude" | "lilac" | "warning" | "danger" | "neutral";
    icon?: BadgeIconKind;
  } | null;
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

const CONFETTI_PARTICLES = [
  { dx: "-26px", dy: "-18px", rot: "-45deg", color: "#52c1a0", delay: "0ms" },
  { dx: "-14px", dy: "-26px", rot: "35deg", color: "#9faef5", delay: "30ms" },
  { dx: "-2px", dy: "-22px", rot: "-20deg", color: "#e8a16c", delay: "50ms" },
  { dx: "10px", dy: "-28px", rot: "60deg", color: "#b1a5eb", delay: "20ms" },
  { dx: "22px", dy: "-20px", rot: "-55deg", color: "#52c1a0", delay: "40ms" },
  { dx: "30px", dy: "-12px", rot: "40deg", color: "#e29f78", delay: "60ms" },
  { dx: "-22px", dy: "14px", rot: "25deg", color: "#9faef5", delay: "35ms" },
  { dx: "-8px", dy: "18px", rot: "-35deg", color: "#e8a16c", delay: "15ms" },
  { dx: "8px", dy: "16px", rot: "50deg", color: "#52c1a0", delay: "45ms" },
  { dx: "24px", dy: "12px", rot: "-25deg", color: "#b1a5eb", delay: "25ms" }
];

function renderPlanIcon(plan: string) {
  const key = plan.toLowerCase();
  if (key.includes("team")) return <Users size={10} strokeWidth={2} />;
  if (key.includes("enterprise")) return <Building2 size={10} strokeWidth={2} />;
  if (key.includes("pro") || key.includes("max")) return <Crown size={10} strokeWidth={2} />;
  if (key.includes("plus")) return <Sparkles size={10} strokeWidth={2} />;
  if (key.includes("free")) return <User size={10} strokeWidth={2} />;
  return null;
}

function renderBadgeIcon(icon?: BadgeIconKind) {
  switch (icon) {
    case "active": return <CheckCircle2 size={10} strokeWidth={2.2} />;
    case "oauth": return <KeyRound size={10} strokeWidth={2.1} />;
    case "limit": return <AlertTriangle size={10} strokeWidth={2.1} />;
    case "warn": return <AlertCircle size={10} strokeWidth={2.1} />;
    case "error": return <XCircle size={10} strokeWidth={2.1} />;
    default: return null;
  }
}

export function QuotaRow({
  lang,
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
  const prevPctRef = useRef<Record<string, number | null>>({});
  const [celebrating, setCelebrating] = useState<Record<string, number>>({});

  const visibleMeters = meters.slice(0, 2);
  const pctKey = visibleMeters.map((m) => `${m.label}:${m.remainingPercent ?? "n"}`).join("|");

  useEffect(() => {
    const prevMap = prevPctRef.current;
    const triggered: string[] = [];

    for (const meter of visibleMeters) {
      const prev = prevMap[meter.label];
      const curr = meter.remainingPercent;
      if (prev !== undefined && prev !== null && curr !== null && curr - prev >= 5) {
        triggered.push(meter.label);
      }
      prevMap[meter.label] = curr;
    }

    if (triggered.length === 0) return;

    setCelebrating((current) => {
      const next = { ...current };
      for (const label of triggered) {
        next[label] = (next[label] ?? 0) + 1;
      }
      return next;
    });

    const timer = window.setTimeout(() => {
      setCelebrating((current) => {
        const next = { ...current };
        for (const label of triggered) {
          delete next[label];
        }
        return next;
      });
    }, 900);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pctKey]);

  const hasMenu = Boolean(onRefresh || onWarmup || onReauth || onRename || onExport || onDelete);

  const commitRename = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== title && onRename) onRename(trimmed);
    setEditing(false);
  };

  const badgeClass = badge
    ? badge.variant === "neutral" ? "pill" : `pill pill--${badge.variant}`
    : "";

  const meterData = visibleMeters.map((meter) => {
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
    return { meter, reset, pct, pacing, paceClass, paceLabel, burn };
  });

  const anyMeta = meterData.some((d) => Boolean((d.pacing && d.paceLabel) || d.burn));

  return (
    <div className={`quota-row${isActive ? " quota-row--active" : ""}`}>
      <div className="quota-row__id">
        <div className="quota-row__title">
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
              style={{ height: 24, padding: "0 7px", width: 160 }}
            />
          ) : (
            <strong title={title}>{title}</strong>
          )}
          {plan && (
            <span className="pill">
              {renderPlanIcon(plan)}
              <span>{plan}</span>
            </span>
          )}
          {badge && (
            <span className={badgeClass}>
              {renderBadgeIcon(badge.icon)}
              <span>{badge.text}</span>
            </span>
          )}
        </div>
        {subtitle && <div className="quota-row__sub">{subtitle}</div>}
      </div>

      <div>
        {!isLinked ? (
          <span className="row-note">{unlinkedNote ?? t.row.unlinkedNote}</span>
        ) : (
          <div className="meter-pair">
            {meterData.map(({ meter, reset, pct, pacing, paceClass, paceLabel, burn }) => {
              const celebrateKey = celebrating[meter.label];
              return (
                <div className="meter" key={meter.label}>
                  <div className="meter__head">
                    <span className="meter__left">
                      <span className="meter__label">{meter.label}</span>
                      {reset && <span className="meter__reset tabular">{reset}</span>}
                    </span>
                    <span
                      className="meter__pct tabular"
                      style={{ color: pct !== null ? quotaBarColor(pct, "var(--ink-strong)") : "var(--ink-faint)" }}
                    >
                      {pct !== null ? `${Math.round(pct)}%` : "-"}
                    </span>
                  </div>

                  <div className="meter__track">
                    <div className="meter__bar-clip">
                      {pct !== null ? (
                        <div
                          className={`meter__fill${isRefreshing ? " meter__fill--refreshing" : ""}${celebrateKey ? " meter__fill--pop" : ""}`}
                          style={{
                            width: `${Math.max(0, Math.min(100, pct))}%`,
                            backgroundColor: isRefreshing ? undefined : quotaBarColor(pct, meter.baseColor)
                          }}
                        />
                      ) : (
                        <div className={`meter__empty${isRefreshing ? " meter__empty--refreshing" : ""}`} />
                      )}
                    </div>
                    {pacing && (
                      <span
                        className="meter__pace-tick"
                        style={{ left: `${Math.max(1, Math.min(99, pacing.expectedRemainingPct))}%` }}
                        title={t.row.paceTooltip(pacing.usedPct, pacing.elapsedPct)}
                        aria-hidden="true"
                      />
                    )}
                    {celebrateKey && (
                      <span className="meter-confetti" key={celebrateKey} aria-hidden="true">
                        {CONFETTI_PARTICLES.map((p, idx) => (
                          <span
                            key={idx}
                            style={
                              {
                                "--dx": p.dx,
                                "--dy": p.dy,
                                "--rot": p.rot,
                                "--color": p.color,
                                "--delay": p.delay
                              } as CSSProperties
                            }
                          />
                        ))}
                      </span>
                    )}
                  </div>

                  {anyMeta && (
                    <div className="meter__meta">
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
                              ? `${t.row.burnTooltip(burn.windowsNeeded, burn.windowsAvailable, burn.weeklyRemainingPct)} - ${t.row.burnRisk}`
                              : t.row.burnTooltip(burn.windowsNeeded, burn.windowsAvailable, burn.weeklyRemainingPct)
                          }
                        >
                          <Flame size={9} strokeWidth={2.1} />
                          {burn.label}
                        </span>
                      )}
                    </div>
                  )}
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
