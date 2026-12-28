import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { computeTotalBurnedWindows } from "../../electron/core/burn-calc";
import type { OrchestratorState } from "../../electron/core/types";
import { formatCountdown, remainingPct } from "../lib/format";
import { getStrings } from "../lib/i18n";

const DIGIT_ROWS = [
  "018390274650123786490275103846927150638492071563840927615038492710638492075163840927",
  "739105826403197285601492837650129473860192847350612983746501928374650192837465019283",
  "406192837501928346750192837460192837501928346750192837460192837501928346750192837460",
  "927461038502719364801927463850192736401829375640192837501928346750192837460192837501"
];

interface ProfileHeaderProps {
  state: OrchestratorState;
  nowMs: number;
  onRenameProfile: (name: string) => void;
}

export function ProfileHeader({ state, nowMs, onRenameProfile }: ProfileHeaderProps) {
  const t = getStrings(state.settings.language);
  const lang = state.settings.language;
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(state.profileName);

  useEffect(() => {
    setDraft(state.profileName);
  }, [state.profileName]);

  useEffect(() => {
    const node = fieldRef.current;
    if (!node) return;
    const pref = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      node.dataset.running = String(!document.hidden && !pref.matches);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    pref.addEventListener("change", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      pref.removeEventListener("change", sync);
    };
  }, []);

  const commitName = () => {
    const trimmed = draft.trim();
    if (trimmed !== state.profileName && trimmed.length > 0) {
      onRenameProfile(trimmed);
    } else if (trimmed.length === 0) {
      onRenameProfile("");
    }
    setEditing(false);
  };

  const initials = state.profileName
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "U";

  const codexPrimarySamples = state.accounts
    .filter((a) => Boolean(a.rawAuthJson) && a.cachedUsage?.primaryWindow)
    .map((a) => Math.round(remainingPct(a.cachedUsage!.primaryWindow!.usedPercent)));
  const codexAvgPct = codexPrimarySamples.length > 0
    ? Math.round(codexPrimarySamples.reduce((s, v) => s + v, 0) / codexPrimarySamples.length)
    : null;
  const activeCodex = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const activeCodexPct = activeCodex?.cachedUsage?.primaryWindow
    ? Math.round(remainingPct(activeCodex.cachedUsage.primaryWindow.usedPercent))
    : null;

  const claudePrimarySamples = state.claudeAccounts
    .filter((a) => Boolean(a.rawCredentialsJson) && a.cachedUsage?.primaryWindow)
    .map((a) => Math.round(remainingPct(a.cachedUsage!.primaryWindow!.usedPercent)));
  const claudeAvgPct = claudePrimarySamples.length > 0
    ? Math.round(claudePrimarySamples.reduce((s, v) => s + v, 0) / claudePrimarySamples.length)
    : null;

  const agPrimarySamples = state.antigravity.status === "connected"
    ? state.antigravity.groups
        .map((g) => g.buckets.find((b) => b.window === "5h")?.remainingPercent ?? null)
        .filter((v): v is number => v !== null)
        .map((v) => Math.round(v))
    : [];
  const agAvgPct = agPrimarySamples.length > 0
    ? Math.round(agPrimarySamples.reduce((s, v) => s + v, 0) / agPrimarySamples.length)
    : null;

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

  const burned = computeTotalBurnedWindows({
    accounts: state.accounts,
    claudeAccounts: state.claudeAccounts,
    antigravity: state.antigravity,
    settings: state.settings
  });

  return (
    <section className="profile-card">
      <div ref={fieldRef} className="profile-digits" aria-hidden="true">
        <div className="profile-digits__rows">
          {DIGIT_ROWS.map((row, idx) => (
            <div
              key={idx}
              className="profile-digits__row"
              style={{ "--duration": `${66 + idx * 8}s` } as React.CSSProperties}
            >
              <span>{row}</span>
              <span>{row}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="profile-card__left">
        <div className="profile-avatar" aria-hidden="true">{initials}</div>
        <div className="profile-card__info">
          {editing ? (
            <input
              type="text"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitName();
                if (e.key === "Escape") {
                  setDraft(state.profileName);
                  setEditing(false);
                }
              }}
              style={{ height: 26, padding: "0 8px", width: 170 }}
            />
          ) : (
            <button
              type="button"
              className="profile-name-btn"
              onClick={() => { setDraft(state.profileName); setEditing(true); }}
              title={t.profile.editName}
            >
              <strong>{state.profileName}</strong>
              <Pencil size={12} className="profile-name-btn__icon" />
            </button>
          )}
          <div className="profile-card__meta tabular">
            <span>{totalCount} {t.profile.accounts}</span>
            {avgUsed !== null ? (
              <span>· {avgUsed}% {t.profile.avgUsed}</span>
            ) : (
              <span>· {t.profile.noData}</span>
            )}
            {burned.sampleCount > 0 && (
              <span title={t.profile.burnedTooltip}>· {t.profile.burnedWindows(burned.totalBurned)}</span>
            )}
            {nextReset && <span>· {t.profile.nextReset} {nextReset}</span>}
          </div>
        </div>
      </div>

      <div className="provider-pills">
        {state.accounts.length > 0 && (
          <span
            className="provider-pill tabular"
            title={
              codexPrimarySamples.length > 0
                ? `Codex avg ${codexAvgPct}% (${codexPrimarySamples.length})${activeCodexPct !== null ? ` · active ${activeCodexPct}%` : ""}`
                : undefined
            }
          >
            Codex
            <strong>{codexAvgPct !== null ? `${codexAvgPct}%` : "-"}</strong>
          </span>
        )}
        {state.claudeAccounts.length > 0 && (
          <span
            className="provider-pill tabular"
            title={claudePrimarySamples.length > 0 ? `Claude avg ${claudeAvgPct}% (${claudePrimarySamples.length})` : undefined}
          >
            Claude
            <strong>{claudeAvgPct !== null ? `${claudeAvgPct}%` : "-"}</strong>
          </span>
        )}
        {state.antigravity.status === "connected" && (
          <span
            className="provider-pill tabular"
            title={agPrimarySamples.length > 0 ? `Antigravity avg ${agAvgPct}% (${agPrimarySamples.length})` : undefined}
          >
            Antigravity
            <strong>{agAvgPct !== null ? `${agAvgPct}%` : "-"}</strong>
          </span>
        )}
      </div>
    </section>
  );
}
