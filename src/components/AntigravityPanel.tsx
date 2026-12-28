import type { AntigravitySnapshot } from "../../electron/core/types";
import { formatCountdown, quotaBarColor } from "../lib/format";
import { Icon } from "./Icons";

interface Props {
  snapshot: AntigravitySnapshot;
  isRefreshing: boolean;
  nowMs: number;
  onRefresh: () => void;
  onOpenLogin: () => void;
}

export function AntigravityPanel({ snapshot, isRefreshing, nowMs, onRefresh, onOpenLogin }: Props) {
  const statusPill = () => {
    switch (snapshot.status) {
      case "connected":
        return <span className="pill pill--lilac">Połączone</span>;
      case "signedOut":
        return <span className="pill pill--warning">Wylogowane</span>;
      case "cliMissing":
        return <span className="pill pill--danger">Brak CLI agy</span>;
      case "error":
        return <span className="pill pill--danger">Błąd odczytu</span>;
    }
  };

  return (
    <section className="panel">
      <div className="section-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`dot${snapshot.status === "connected" ? " dot--lilac" : " dot--pending"}`} />
          <h2>Antigravity</h2>
          {statusPill()}
        </div>

        <div className="section-bar__right">
          {snapshot.status === "signedOut" && (
            <button type="button" className="btn btn--sm" onClick={onOpenLogin}>
              <Icon name="terminal" size={13} />
              Zaloguj w terminalu
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            disabled={isRefreshing}
            onClick={onRefresh}
            title="Sprawdź limity Antigravity"
            aria-label="Odśwież Antigravity"
          >
            <Icon name="refresh" size={14} className={isRefreshing ? "spin" : ""} />
          </button>
        </div>
      </div>

      {snapshot.status === "connected" && snapshot.groups.length > 0 ? (
        <div className="ag-groups">
          {snapshot.groups.map((group) => (
            <div className="ag-group" key={group.name}>
              <div className="ag-group__head">
                <h3>{group.name}</h3>
                {group.description && <p>{group.description}</p>}
              </div>

              {group.buckets.map((bucket) => {
                const pct = bucket.remainingPercent;
                const resetText = formatCountdown(bucket.resetAt, null, nowMs) ?? bucket.resetLabel;
                const label = bucket.window === "5h"
                  ? "Okno 5 godz."
                  : bucket.window === "weekly"
                    ? "Limit tygodniowy"
                    : bucket.label;
                return (
                  <div className="quota" key={bucket.id}>
                    <div className="quota__head">
                      <span className="quota__label">{label}</span>
                      <span className="quota__value" style={{ color: pct !== null ? quotaBarColor(pct, "var(--ink-strong)") : "var(--ink-soft)" }}>
                        {pct !== null ? `${Math.round(pct)}%` : "—"}
                      </span>
                    </div>
                    <div className="quota__track">
                      {pct !== null ? (
                        <div
                          className="quota__fill"
                          style={{
                            width: `${pct}%`,
                            background: quotaBarColor(pct, bucket.window === "weekly" ? "var(--weekly)" : "var(--antigravity)")
                          }}
                        />
                      ) : (
                        <div className="quota__empty" />
                      )}
                    </div>
                    <span className="quota__foot">{resetText ? `reset za ${resetText}` : "pełny zapas"}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : snapshot.status === "signedOut" ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--ink-soft)" }}>
          Kliknij „Zaloguj w terminalu”, aby uruchomić `agy login` i wyświetlić grupy modeli oraz ich limity.
        </p>
      ) : snapshot.status === "cliMissing" ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--ink-soft)" }}>
          Nie wykryto polecenia `agy` w standardowych ścieżkach systemowych.
        </p>
      ) : snapshot.errorMessage ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--danger)" }}>{snapshot.errorMessage}</p>
      ) : null}

      {snapshot.rawOutput && (
        <details className="raw-output">
          <summary>Szczegóły odczytu CLI</summary>
          <pre>{snapshot.rawOutput}</pre>
        </details>
      )}
    </section>
  );
}
