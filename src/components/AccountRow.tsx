import { useState } from "react";
import type { CodexAccount } from "../../electron/core/types";
import {
  formatCountdown,
  formatEmail,
  formatPlan,
  formatTimeShort,
  isExhausted,
  quotaBarColor,
  remainingPct
} from "../lib/format";
import { Icon } from "./Icons";

interface AccountRowProps {
  account: CodexAccount;
  isActive: boolean;
  isRecommendedNext: boolean;
  isRefreshing: boolean;
  isWarming: boolean;
  isLoggingIn: boolean;
  maskEmails: boolean;
  nowMs: number;
  onSwitch: () => void;
  onOAuthLink: (switchImmediately: boolean) => void;
  onCancelOAuth: () => void;
  onRefresh: () => void;
  onWarmup: () => void;
  onRename: (label: string) => void;
  onExport: () => void;
  onDelete: () => void;
}

export function AccountRow({
  account,
  isActive,
  isRecommendedNext,
  isRefreshing,
  isWarming,
  isLoggingIn,
  maskEmails,
  nowMs,
  onSwitch,
  onOAuthLink,
  onCancelOAuth,
  onRefresh,
  onWarmup,
  onRename,
  onExport,
  onDelete
}: AccountRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(account.label);

  const linked = Boolean(account.rawAuthJson);
  const exhausted = isExhausted(account);
  const primary = account.cachedUsage?.primaryWindow ?? null;
  const secondary = account.cachedUsage?.secondaryWindow ?? null;
  const p5 = primary ? remainingPct(primary.usedPercent) : null;
  const p7 = secondary ? remainingPct(secondary.usedPercent) : null;
  const reset5 = primary ? formatCountdown(primary.resetAt, primary.resetAfterSeconds, nowMs) : null;
  const reset7 = secondary ? formatCountdown(secondary.resetAt, secondary.resetAfterSeconds, nowMs) : null;

  const dotClass = isActive
    ? "dot dot--active"
    : !linked
      ? "dot dot--pending"
      : exhausted
        ? "dot dot--exhausted"
        : "dot dot--ready";

  const commitRename = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== account.label) onRename(trimmed);
    setEditingName(false);
  };

  return (
    <div className={`account-row${isActive ? " account-row--active" : ""}${!linked ? " account-row--unlinked" : ""}`}>
      <div className="account-row__identity">
        <div className="account-row__title">
          <span className={dotClass} />
          {editingName ? (
            <input
              type="text"
              value={nameDraft}
              autoFocus
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setEditingName(false);
              }}
              style={{ height: 24, padding: "0 8px", width: 150 }}
            />
          ) : (
            <strong>{account.label}</strong>
          )}
          <span className="pill">{formatPlan(account.planType)}</span>
          {isActive && <span className="pill pill--accent">Aktywne</span>}
          {!isActive && isRecommendedNext && <span className="pill pill--accent">Następne</span>}
          {!linked && <span className="pill pill--warning">OAuth</span>}
          {exhausted && (
            <span className="pill pill--danger">
              {reset5 ? `Limit · ${reset5}` : "Limit"}
            </span>
          )}
        </div>

        <div className="account-row__sub">
          <span>{formatEmail(account.email, maskEmails)}</span>
          {account.cachedUsage?.fetchedAt && (
            <span className="mono">· {formatTimeShort(account.cachedUsage.fetchedAt)}</span>
          )}
          {account.lastWarmupAt && (
            <span className="mono">· warm-up {formatTimeShort(account.lastWarmupAt)}</span>
          )}
        </div>
      </div>

      <div>
        {!linked ? (
          <div className="slot-banner">
            <Icon name="key" size={13} />
            <span>Slot w puli — kliknij Zaloguj OAuth, aby pobrać limit i podpiąć konto.</span>
          </div>
        ) : (
          <div className="quota-grid">
            <div className="quota">
              <div className="quota__head">
                <span className="quota__label">Okno 5 godz.</span>
                <span className="quota__value" style={{ color: p5 !== null ? quotaBarColor(p5, "var(--ink-strong)") : "var(--ink-soft)" }}>
                  {p5 !== null ? `${Math.round(p5)}%` : "—"}
                </span>
              </div>
              <div className="quota__track">
                {p5 !== null ? (
                  <div
                    className="quota__fill"
                    style={{ width: `${p5}%`, background: quotaBarColor(p5, "var(--accent)") }}
                  />
                ) : (
                  <div className="quota__empty" />
                )}
              </div>
              <span className="quota__foot">{reset5 ? `reset za ${reset5}` : "brak czasu resetu"}</span>
            </div>

            <div className="quota">
              <div className="quota__head">
                <span className="quota__label">Tydzień</span>
                <span className="quota__value" style={{ color: p7 !== null ? quotaBarColor(p7, "var(--ink-strong)") : "var(--ink-soft)" }}>
                  {p7 !== null ? `${Math.round(p7)}%` : "—"}
                </span>
              </div>
              <div className="quota__track">
                {p7 !== null ? (
                  <div
                    className="quota__fill"
                    style={{ width: `${p7}%`, background: quotaBarColor(p7, "var(--weekly)") }}
                  />
                ) : (
                  <div className="quota__empty" />
                )}
              </div>
              <span className="quota__foot">{reset7 ? `reset za ${reset7}` : "brak okna tygodniowego"}</span>
            </div>
          </div>
        )}
      </div>

      <div className="account-row__actions">
        {isLoggingIn ? (
          <button type="button" className="btn btn--sm" onClick={onCancelOAuth}>
            Anuluj OAuth
          </button>
        ) : !linked ? (
          <button type="button" className="btn btn--sm btn--primary" onClick={() => onOAuthLink(true)}>
            Zaloguj OAuth
          </button>
        ) : !isActive ? (
          <button
            type="button"
            className={`btn btn--sm${exhausted ? "" : " btn--primary"}`}
            onClick={onSwitch}
          >
            Przełącz
          </button>
        ) : null}

        {linked && (
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={() => onOAuthLink(true)}
              title="Odśwież sesję przez przeglądarkę (OAuth)"
              aria-label="Zaloguj ponownie przez OAuth"
            >
              <Icon name="key" size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={isRefreshing}
              onClick={onRefresh}
              title="Sprawdź limit tego konta"
              aria-label="Sprawdź limit"
            >
              <Icon name="refresh" size={14} className={isRefreshing ? "spin" : ""} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={isWarming}
              onClick={onWarmup}
              title="Wyślij minimalne zapytanie warm-up"
              aria-label="Rozgrzej konto"
            >
              <Icon name="flame" size={14} className={isWarming ? "spin" : ""} />
            </button>
          </>
        )}

        <button
          type="button"
          className="icon-btn"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Więcej opcji"
        >
          <Icon name="more" size={14} />
        </button>

        {menuOpen && (
          <div className="menu-popover" onMouseLeave={() => setMenuOpen(false)}>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setNameDraft(account.label);
                setEditingName(true);
              }}
            >
              Zmień nazwę
            </button>
            {linked && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOAuthLink(false);
                }}
              >
                Pobierz limit w tle (OAuth)
              </button>
            )}
            {linked && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onExport();
                }}
              >
                Eksportuj auth.json
              </button>
            )}
            <button
              type="button"
              className="is-danger"
              onClick={() => {
                setMenuOpen(false);
                onDelete();
              }}
            >
              Usuń z listy
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
